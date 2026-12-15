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

const encode = (data) => JSON.stringify(data, null, 2) + "\n";

// New guides supply plain text to the pinned Frame. Never accept markup,
// arbitrary components, links, schema, embedded assets or navigation edits.
function checkGuides(base, head, routes, policy) {
  const originalCount = JSON.parse(blob(approved, "lib/site-config.json"))
    .routes.length;
  const previous = JSON.parse(blob(base, "lib/site-config.json")).routes;
  const extra = routes.slice(originalCount);
  const prior = previous.slice(originalCount);
  assert.deepEqual(
    extra.slice(0, prior.length),
    prior,
    "Previously published guide changed",
  );
  if (extra.length) {
    const registry = "components/native/registry.tsx";
    assert.equal(
      git("rev-parse", base + ":" + registry),
      git("rev-parse", policy + ":" + registry),
      "Install the approved guide template first",
    );
  }
  const files = [];
  function plain(value, min, max) {
    assert(
      typeof value === "string" &&
        value.length >= min &&
        value.length <= max &&
        value.trim() === value &&
        /[\p{L}\p{N}]/u.test(value) &&
        /^[\p{L}\p{M}\p{N} .,!?%()'’:+/–—|“”-]+$/u.test(value) &&
        !value.includes("://") &&
        !/\S{48}/u.test(value),
      "Expected plain guide text",
    );
  }
  for (const [index, route] of extra.entries()) {
    const { path, contentKey, title, description, navLabel, lastModified } =
      route;
    const slug = /^\/guides\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/.exec(path)?.[1];
    assert(
      typeof path === "string" &&
        slug &&
        slug.length <= 64 &&
        contentKey === "guide-" + slug,
      "Invalid guide path",
    );
    assert(
      typeof lastModified === "string" &&
        /^\d{4}-\d\d-\d\d$/.test(lastModified) &&
        Number.isFinite(Date.parse(lastModified)) &&
        new Date(lastModified).toISOString().slice(0, 10) === lastModified,
      "Invalid sitemap date",
    );
    plain(title, 10, 95);
    plain(description, 40, 180);
    plain(navLabel, 3, 50);
    assert.deepEqual(
      route,
      {
        path,
        contentKey,
        title,
        description,
        index: true,
        canonical: path,
        navLabel,
        role: "guide",
        routeArchetype: "article_guide",
        indexPolicy: "index",
        publicExposure: true,
        coverageMode: "direct_screen",
        lastModified,
      },
      "Invalid guide metadata",
    );
    const file = "content/" + contentKey + ".json";
    if (index >= prior.length) {
      assert(
        !git("ls-tree", base, "--", file),
        "Cannot reuse existing content",
      );
    }
    files.push(file);
    const raw = blob(head, file);
    const { h1, heroText, sections } = JSON.parse(raw);
    plain(h1, 5, 85);
    plain(heroText, 20, 360);
    assert(
      Array.isArray(sections) && sections.length >= 1 && sections.length <= 12,
      "Invalid guide sections",
    );
    const ids = new Set();
    for (const section of sections) {
      const { id, title, body } = section;
      assert(
        typeof id === "string" &&
          /^guide-[a-z][a-z0-9-]{0,50}$/.test(id) &&
          !ids.has(id),
        "Invalid section id",
      );
      ids.add(id);
      plain(title, 3, 90);
      plain(body, 12, 1200);
      assert.deepEqual(
        section,
        { id, title, body },
        "Unexpected section fields",
      );
    }
    assert(
      raw === encode({ title, description, h1, heroText, ctas: [], sections }),
      "Unexpected guide content",
    );
  }
  for (const key of ["path", "contentKey", "title", "description"])
    assert.equal(
      new Set(routes.map((r) => r[key])).size,
      routes.length,
      "Duplicate route " + key,
    );
  return { files, added: files.slice(prior.length) };
}

// Require the exact file bytes the trusted template would emit. Parsing JSON
// alone would silently discard duplicate keys and cannot verify executable code.
function verifyTemplates(ref) {
  const config = "lib/site-config.json";
  const original = JSON.parse(blob(approved, config));
  const raw = blob(ref, config);
  const proposed = JSON.parse(raw);
  assert.equal(raw, encode(proposed), "Noncanonical route config");
  proposed.routes = proposed.routes.slice(0, original.routes.length);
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
      (file === config ? encode(proposed) : blob(ref, file)) === expected,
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
  const guides = checkGuides(
    base,
    head,
    JSON.parse(blob(head, "lib/site-config.json")).routes,
    policy,
  );
  for (const file of guides.added) allowed.add(file);
  for (const file of files)
    assert(allowed.has(file), "Outside automatic policy: " + file);
  for (const file of guides.files) allowed.add(file);
  for (const file of changes(approved, head)) {
    if (
      /^(ops\/|components\/native\/registry\.tsx$|AGENTS\.md$|wrangler\.toml$|\.github\/workflows\/non-ui\.yml$)/.test(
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
