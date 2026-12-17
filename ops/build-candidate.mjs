// Invoke in a clean, full, trusted clone, with the proposed commit fetched
// as a local branch. No cloud credentials, PR scripts or remote build outputs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  digest,
  git,
  inventory,
  verifyPackage,
  verifySource,
  visualDigest,
} from "./non-ui.mjs";

const [mode, base, head, output, expected, ...rest] = process.argv.slice(2);
assert(
  ["inspect", "build", "verify", "merged"].includes(mode) &&
    !rest.length &&
    (mode === "inspect"
      ? !output
      : output && (mode === "build" ? !expected : expected)),
  "Expected inspect BASE HEAD | build BASE HEAD NEW_DIR | verify|merged BASE HEAD DIR TRUSTED_SHA256",
);
const main = "refs/heads/main";
const repo = "https://github.com/wxic2758-create/watermark-remover.git";
const site = "https://watermarkremovernow.com/";
const policy = git("rev-parse", "HEAD");
// The independent runner must first select this revision outside the checkout.
// The PR's inspect job is advisory and cannot issue or verify a receipt.
if (mode !== "inspect") {
  assert.equal(
    policy,
    process.env.WMRN_POLICY_SHA,
    "Missing or mismatched external policy SHA",
  );
}
function inspect() {
  assert.equal(git("rev-parse", "HEAD"), policy, "Policy revision changed");
  assert(!git("status", "--porcelain"), "Need a clean policy checkout");
  const response = execFileSync(
    "curl",
    ["-q", "-fsSi", "--max-time", "25", "-H", "Cache-Control: no-cache", site],
    { encoding: "utf8" },
  );
  const marker = response.match(
    /name="shipsite-version" content="(wmrn-[a-f0-9]{12})"/,
  )?.[1];
  const worker = response.match(
    /^x-shipsite-worker-version: ([a-f0-9-]{36})\r?$/im,
  )?.[1];
  assert(marker && worker, "Missing live version evidence");
  const tag = "refs/tags/production-" + marker + "^{}";
  const remote = new Map(
    git("ls-remote", repo, main, tag)
      .split("\n")
      .map((row) => row.split("\t").reverse()),
  );
  const current = remote.get(main);
  const source = verifySource(
    base,
    head,
    mode === "merged" ? base : current,
    remote.get(tag),
    policy,
  );
  if (mode === "merged") {
    assert.match(current, /^[a-f0-9]{40}$/);
    assert.equal(
      git("rev-parse", current + "^{tree}"),
      source.tree,
      "Merged tree differs from approved candidate",
    );
    git("merge-base", "--is-ancestor", base, current);
  }
  return { ...source, policy, marker, worker };
}
const source = inspect();
console.log("Verified source", source);
const bundle = join(output || ".", "bundle");
const receipt = join(output || ".", "receipt.json");
if (mode === "build") {
  mkdirSync(output, { mode: 0o700 });
  const tmp = mkdtempSync(join(tmpdir(), "wmrn-build-"));
  const cwd = join(tmp, "source");
  try {
    execFileSync("git", [
      "clone",
      "--quiet",
      "--no-hardlinks",
      "--no-checkout",
      ".",
      cwd,
    ]);
    execFileSync("git", ["checkout", "--quiet", "--detach", head], { cwd });
    const env = Object.fromEntries(
      [
        "PATH",
        "HOME",
        "TMPDIR",
        "LANG",
        "USER",
        "PLAYWRIGHT_BROWSERS_PATH",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "NO_PROXY",
      ]
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    );
    Object.assign(env, {
      WRANGLER_SEND_METRICS: "false",
      NEXT_TELEMETRY_DISABLED: "1",
      CI: "1",
      XDG_CONFIG_HOME: join(tmp, "config"),
    });
    const run = (cmd, ...args) =>
      execFileSync(cmd, args, { cwd, env, stdio: "inherit", timeout: 900000 });
    const marker = execFileSync(
      process.execPath,
      [resolve("ops/check-release.mjs"), "--marker"],
      { cwd, env, encoding: "utf8" },
    ).trim();
    env.NEXT_PUBLIC_SHIPSITE_VERSION_ID = marker;
    run("npm", "ci", "--no-audit", "--no-fund", "--prefer-offline");
    run("npm", "test");
    run(process.execPath, resolve("ops/check-design.mjs"));
    run(
      process.execPath,
      "node_modules/wrangler/bin/wrangler.js",
      "deploy",
      "--env",
      "production",
      "--dry-run",
      "--outdir",
      join(tmp, "pack"),
    );
    mkdirSync(bundle);
    cpSync(join(cwd, "dist"), join(bundle, "dist"), { recursive: true });
    cpSync(join(cwd, "wrangler.toml"), join(bundle, "wrangler.toml"));
    cpSync(join(tmp, "pack/worker.js"), join(bundle, "worker.mjs"));
    const files = inventory(bundle);
    assert.equal(
      visualDigest(files),
      JSON.parse(
        readFileSync(new URL("./design-baseline.json", import.meta.url)),
      ).files.assets,
      "Packaged visual asset paths or bytes differ from the approved release",
    );
    assert.deepEqual(inspect(), source, "Release state changed while building");
    const bytes = JSON.stringify({ source, marker, files }, null, 2) + "\n";
    writeFileSync(receipt, bytes, { flag: "wx" });
    console.log(
      "Record in the trusted builder log",
      digest(bytes),
      Object.keys(files).length,
      "files",
      marker,
    );
  } finally {
    rmSync(tmp, { force: true, recursive: true });
  }
} else if (mode !== "inspect") {
  verifyPackage(bundle, readFileSync(receipt), expected, source);
  console.log(
    "Verified",
    mode === "merged" ? "merged" : "proposed",
    "package. No upload or traffic change.",
  );
}
