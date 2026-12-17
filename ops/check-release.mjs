// Read-only. Run from the repository root with a full clone and tags.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

const origin = "https://github.com/wxic2758-create/watermark-remover.git";
const site = "https://watermarkremovernow.com";
const baseline = "a38a4f839b297b5d7c1f874f26bcb2f8174ecc75";
const firstRelease = "wmrn-2b45f40d886b";
const [mode = "--check", ...rest] = process.argv.slice(2);
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", timeout: 30000 }).trimEnd();
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const read = (file) => readFileSync(file, "utf8");
const sourcePath =
  /^(app\/|components\/|content\/|lib\/|backend\/|migrations\/|public\/|scripts\/|asset-manifest\.json$|tsconfig\.json$|next\.config\.ts$|postcss\.config\.mjs$|package(-lock)?\.json$|worker\.mjs$|wrangler\.toml$)/;

function includesCommit(sha) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  try {
    git("merge-base", "--is-ancestor", sha, "HEAD");
  } catch {
    throw Error(
      "Missing release ancestor " +
        sha +
        ". Fetch the complete history and reconcile with main.",
    );
  }
}

function localMarker() {
  includesCommit(baseline);
  const dirty = git("status", "--porcelain", "--untracked-files=all");
  assert(
    !dirty,
    "Commit or resolve local changes before checking a release.\n" +
      dirty.slice(0, 320),
  );
  const files = git("ls-files", "-z")
    .split("\0")
    .filter((s) => sourcePath.test(s))
    .sort();
  for (const file of [
    "components/studio/Workbench.tsx",
    "components/studio/BatchReview.tsx",
    "components/studio/RepairLab.tsx",
    "components/studio/postcards.ts",
    "lib/repair/inpaint.ts",
    "app/llms-full.txt/route.ts",
    "worker.mjs",
  ]) {
    assert(
      files.includes(file) && statSync(file).size,
      "Missing production component " + file,
    );
  }
  const manifest = Object.fromEntries(
    files.map((path) => [path, sha256(readFileSync(path))]),
  );
  return "wmrn-" + sha256(JSON.stringify(manifest)).slice(0, 12);
}

function readMarker(html) {
  const match = html.match(
    /name="shipsite-version" content="(wmrn-[a-f0-9]{12})"/,
  );
  assert(
    match,
    "No recognized production marker. Check the site and the release record.",
  );
  return match[1];
}

function verify(marker) {
  const live = readMarker(
    execFileSync(
      "curl",
      [
        "--fail",
        "--silent",
        "--show-error",
        "--max-time",
        "25",
        "--retry",
        "1",
        "-H",
        "Cache-Control: no-cache",
        site + "/",
      ],
      { encoding: "utf8", timeout: 55000 },
    ),
  );
  const tag = "refs/tags/production-" + live + "^{}";
  const refs = git("ls-remote", origin, "refs/heads/main", tag).split("\n");
  const byName = new Map(refs.map((line) => line.split("\t").reverse()));
  const deployed = byName.get(tag);
  assert(deployed, "Missing annotated production tag for " + live);
  if (live === firstRelease)
    assert.equal(deployed, baseline, "Baseline tag moved");
  includesCommit(deployed);
  assert.equal(
    git("rev-parse", "HEAD"),
    byName.get("refs/heads/main"),
    "HEAD differs from GitHub main",
  );
  if (mode === "--live")
    assert.equal(live, marker, "The site differs from the checked source");
  if (mode === "--built") {
    execFileSync(process.execPath, ["ops/check-design.mjs"], {
      stdio: "inherit",
      timeout: 180000,
    });
    const { routes } = JSON.parse(read("lib/site-config.json"));
    for (const { path } of routes) {
      const html = read("dist" + path + "index.html");
      assert.equal(readMarker(html), marker, "Stale build for " + path);
      assert(
        html.includes('rel="canonical" href="' + site + path + '"'),
        "Wrong canonical for " + path,
      );
    }
  }
  console.log("Verified GitHub main, production ancestry and version markers", {
    source: marker,
    live,
  });
}

try {
  assert(
    (!rest.length &&
      ["--marker", "--check", "--built", "--live"].includes(mode)) ||
      (mode === "--source" && rest.length === 1 && rest[0]),
    "Usage: node ops/check-release.mjs [--marker|--check|--built|--live|--source export.zip]",
  );
  const marker = localMarker();
  if (mode === "--marker") console.log(marker);
  else {
    if (mode === "--source") {
      const { verifyExport } = await import("./verify-export.mjs");
      const files = verifyExport(rest[0]);
      console.log("Source export matches the checked commit", { files });
    }
    verify(marker);
  }
} catch (err) {
  console.error("Release check stopped.", err.message);
  process.exitCode = 1;
}
