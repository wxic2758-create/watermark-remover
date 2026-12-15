// Run from an independently trusted checkout, before materializing a proposed tree.
// This is the narrow automatic lane. Changes outside it need a separate review.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const approved = "1b48c6274c023d99f4284147b8f0a6bf682b19e5";
const sha = /^[0-9a-f]{40}$/;
export const digest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
export const git = (...args) =>
  execFileSync("git", ["--no-replace-objects", ...args], {
    encoding: "utf8",
    timeout: 45000,
    maxBuffer: 4 * 1024 * 1024,
  }).trimEnd();
const allowedCache =
  /^  if \(\["\/llms\.txt", "\/llms-full\.txt", "\/sitemap\.xml"\]\.includes\(pathname\)\) return "public, max-age=(60|120|300), must-revalidate";\n/m;

function blob(ref, file) {
  const name = ref + ":" + file;
  assert(+git("cat-file", "-s", name) < 512 * 1024, "Unexpected source size");
  const bytes = execFileSync("git", [
    "--no-replace-objects",
    "cat-file",
    "blob",
    name,
  ]);
  assert(Buffer.from(bytes.toString()).equals(bytes), "Invalid UTF-8");
  return bytes.toString();
}

// Require the exact file bytes the trusted template would emit. Parsing JSON
// alone would silently discard duplicate keys and cannot verify executable code.
function verifyTemplates(ref) {
  const config = "lib/site-config.json";
  const original = JSON.parse(blob(approved, config));
  const proposed = JSON.parse(blob(ref, config));
  const replacements = new Map();
  const descriptions = new Set();
  for (const [index, route] of original.routes.entries()) {
    const description = proposed.routes[index].description;
    if (description !== route.description) {
      assert(
        typeof description === "string" &&
          /^[\p{L}\p{M}\p{N} .,!?%()'’:+/–-]{40,180}$/u.test(description),
        "Unsafe search description",
      );
      assert(!descriptions.has(description), "Duplicate search description");
      replacements.set(route.description, description);
    }
    descriptions.add(description);
  }
  assert.equal(
    descriptions.size,
    original.routes.length,
    "Duplicate search description",
  );
  for (const file of [
    config,
    ...original.routes.map((r) => "content/" + r.contentKey + ".json"),
  ]) {
    const expected = blob(approved, file).replace(
      /"description": ("[^"\\]*")/g,
      (match, value) => {
        const replacement = replacements.get(JSON.parse(value));
        return replacement
          ? '"description": ' + JSON.stringify(replacement)
          : match;
      },
    );
    assert(
      blob(ref, file) === expected,
      "Unexpected content or inconsistent metadata in " + file,
    );
  }
  const worker = blob(approved, "worker.mjs");
  const incoming = blob(ref, "worker.mjs");
  const line = incoming.match(allowedCache)?.[0] ?? "";
  const anchor = '  if (["/favicon.svg"';
  assert(
    incoming === worker.replace(anchor, line + anchor),
    "Worker change outside discovery cache policy",
  );
}

export function verifySource(
  base,
  head,
  currentMain,
  live,
  policy = git("rev-parse", "HEAD"),
) {
  for (const ref of [base, head, currentMain, live])
    assert.match(ref, sha, "Need a full commit SHA");
  assert.equal(base, currentMain, "Stale base, start again from GitHub main");
  for (const [parent, child] of [
    [approved, live],
    [live, base],
    [base, head],
  ]) {
    try {
      git("merge-base", "--is-ancestor", parent, child);
    } catch {
      throw Error("Missing required ancestor " + parent);
    }
  }
  const routes = JSON.parse(blob(approved, "lib/site-config.json")).routes;
  const allowed = new Set([
    "lib/site-config.json",
    "worker.mjs",
    ...routes.map((r) => "content/" + r.contentKey + ".json"),
  ]);
  const changes = (from, to) =>
    git(
      "diff",
      "--no-ext-diff",
      "--no-renames",
      "--name-only",
      "-z",
      from,
      to,
      "--",
    )
      .split("\0")
      .filter(Boolean);
  const files = changes(base, head);
  assert(files.length, "No product change");
  for (const file of files)
    assert(allowed.has(file), "Outside automatic policy: " + file);
  for (const file of changes(approved, head)) {
    if (
      /^(ops\/|AGENTS\.md$|wrangler\.toml$|\.github\/workflows\/non-ui\.yml$)/.test(
        file,
      ) &&
      git("rev-parse", head + ":" + file) ===
        git("rev-parse", policy + ":" + file)
    )
      continue;
    assert(allowed.has(file), "Unreviewed drift from production: " + file);
  }
  const tree = git("ls-tree", "-r", "-z", head).split("\0").filter(Boolean);
  assert(
    tree.every((row) => row.startsWith("100644 blob ")),
    "Only ordinary source files are allowed",
  );
  verifyTemplates(head);
  return { base, head, live, tree: git("rev-parse", head + "^{tree}"), files };
}

// Use identical root-relative, slash-separated keys for static exports and
// transferred bundles, regardless of the host's path separator.
function fileHashes(root, start) {
  const files = {};
  function visit(path) {
    const file = join(root, path);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      const names = readdirSync(file).sort();
      // Next may leave an empty build ID directory under dist/_next.
      assert(
        names.length || path.startsWith("dist/"),
        "Empty package directory",
      );
      for (const name of names) visit(path ? path + "/" + name : name);
    } else {
      assert(stat.isFile() && stat.nlink === 1, "Unsafe package entry");
      assert(
        path === "worker.mjs" ||
          path === "wrangler.toml" ||
          path.startsWith("dist/"),
        "Unknown package entry",
      );
      files[path] = digest(readFileSync(file));
    }
  }
  visit(start);
  return files;
}

export function visualDigest(files = fileHashes(".", "dist")) {
  const paths = Object.keys(files)
    .filter(
      (path) =>
        /^dist\/(brand|demo|samples|preview)\//.test(path) ||
        /\.(?:css|woff2?|otf|ttf|avif|webp|jpe?g|gif|png|svg|ico)$/i.test(path),
    )
    .sort();
  assert(paths.length, "No protected visual assets");
  return digest(JSON.stringify(paths.map((path) => [path, files[path]])));
}

// Only a protected builder may record this digest. Never read an expected
// digest from inside a transferred artifact or accept a candidate attestation.
export function inventory(root) {
  const files = fileHashes(root, "");
  for (const path of ["worker.mjs", "wrangler.toml", "dist/index.html"])
    assert(files[path], "Missing " + path);
  return files;
}

export function verifyPackage(root, receipt, expected, source) {
  assert.match(expected, /^[a-f0-9]{64}$/, "Missing trusted receipt digest");
  assert.equal(digest(receipt), expected, "Untrusted receipt");
  const record = JSON.parse(receipt);
  assert.deepEqual(
    record.source,
    source,
    "Wrong source, policy or live release",
  );
  assert.deepEqual(
    inventory(root),
    record.files,
    "Artifact bytes differ from the tested package",
  );
}
