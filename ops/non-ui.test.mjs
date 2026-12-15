import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  approved,
  digest,
  git,
  inventory,
  verifyPackage,
  verifySource,
} from "./non-ui.mjs";

test("Check complete candidate trees before checkout or execution", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wmrn-policy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = git("rev-parse", "HEAD");
  execFileSync("git", ["clone", "--local", "--no-hardlinks", "-q", ".", dir]);
  const cmd = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  function candidate(edits) {
    cmd("checkout", "--quiet", "--detach", base);
    for (const [file, change] of Object.entries(edits)) {
      const path = join(dir, file);
      const data = readFileSync(path, "utf8");
      const output = change(data);
      assert.notEqual(output, data);
      writeFileSync(path, output);
      cmd("add", "--", file);
    }
    cmd(
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "user.name=Fixture",
      "commit",
      "--quiet",
      "-m",
      "Candidate",
    );
    return cmd("rev-parse", "HEAD");
  }
  const check = (head, parent = base, current = base, live = approved) => {
    const root = process.cwd();
    try {
      process.chdir(dir);
      return verifySource(parent, head, current, live, base);
    } finally {
      process.chdir(root);
    }
  };
  const home = "content/home.json";
  const description = JSON.parse(readFileSync(home)).description;
  const seo = (s) =>
    s.replaceAll(
      description,
      "Edit photos privately in your browser and save the results as a ZIP.",
    );
  const backend = (s) =>
    s.replace(
      '  if (["/favicon.svg"',
      '  if (["/llms.txt", "/llms-full.txt", "/sitemap.xml"].includes(pathname)) return "public, max-age=300, must-revalidate";\n  if (["/favicon.svg"',
    );
  const good = candidate({ [home]: seo, "lib/site-config.json": seo });
  await t.test("Allow consistent search metadata", () =>
    assert.equal(check(good).files.length, 2),
  );
  await t.test("Allow a bounded Worker cache policy", () =>
    assert.deepEqual(check(candidate({ "worker.mjs": backend })).files, [
      "worker.mjs",
    ]),
  );
  await t.test("Reject stale main", () =>
    assert.throws(() => check(good, approved), /Stale base/),
  );
  await t.test("Reject wrong live ancestry", () =>
    assert.throws(() => check(good, base, base, good), /ancestor/),
  );
  await t.test("Reject an older candidate", () =>
    assert.throws(() => check(approved), /ancestor/),
  );
  for (const [title, file, edit, reason] of [
    [
      "visible text",
      home,
      (s) => s.replace('"h1": "Remove watermarks"', '"h1": "Changed"'),
      /Unexpected content/,
    ],
    [
      "duplicate JSON keys",
      home,
      (s) => s.replace("{", '{ "h1":"Changed",'),
      /Unexpected content/,
    ],
    ["inconsistent metadata", home, seo, /Unexpected content/],
    [
      "arbitrary Worker logic",
      "worker.mjs",
      (s) => backend(s) + "\nthrow Error();\n",
      /Worker change/,
    ],
    [
      "layout",
      "app/layout.tsx",
      (s) => s.replace("return children;", "return <main>{children}</main>;"),
      /Outside automatic policy/,
    ],
    [
      "styles",
      "app/globals.css",
      (s) => s + "\nbody{display:none}",
      /Outside automatic policy/,
    ],
    [
      "asset replacement",
      "public/favicon.svg",
      (s) => s + "<!--changed-->",
      /Outside automatic policy/,
    ],
    [
      "policy substitution",
      "ops/check-release.mjs",
      () => "process.exit(0)",
      /Outside automatic policy/,
    ],
    [
      "routing",
      "wrangler.toml",
      (s) => s.replaceAll("watermarkremovernow.com", "example.org"),
      /Outside automatic policy/,
    ],
  ])
    await t.test("Reject " + title, () =>
      assert.throws(() => check(candidate({ [file]: edit })), reason),
    );
});

test("An external digest binds every file and the source identity", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wmrn-artifact-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "dist"));
  for (const file of ["dist/index.html", "worker.mjs", "wrangler.toml"])
    writeFileSync(join(dir, file), file);
  const source = { base: "a", head: "b", worker: "c" };
  const receipt = JSON.stringify({ source, files: inventory(dir) });
  const trusted = digest(receipt);
  verifyPackage(dir, receipt, trusted, source);
  assert.throws(
    () => verifyPackage(dir, receipt, "", source),
    /Missing trusted/,
  );
  assert.throws(
    () => verifyPackage(dir, receipt, trusted, { ...source, worker: "d" }),
    /Wrong source/,
  );
  writeFileSync(join(dir, "dist/index.html"), "changed");
  assert.throws(
    () => verifyPackage(dir, receipt, trusted, source),
    /Artifact bytes/,
  );
  const forged = JSON.stringify({ source, files: inventory(dir) });
  assert.throws(
    () => verifyPackage(dir, forged, trusted, source),
    /Untrusted receipt/,
  );
  symlinkSync("index.html", join(dir, "dist/other"));
  assert.throws(() => inventory(dir), /Unsafe package/);
});
