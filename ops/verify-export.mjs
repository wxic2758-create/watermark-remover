import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { unzipSync } from "fflate";

// Work with Git blobs in memory. Archive paths are never written to disk.
export function verifyExport(path) {
  const tree = execFileSync("git", ["ls-tree", "-r", "-z", "HEAD"], {
    encoding: "utf8",
  });
  const expected = new Map();
  for (const row of tree.split("\0").filter(Boolean)) {
    const match = row.match(/^\d+ blob ([0-9a-f]{40})\t(.+)$/s);
    assert(match, "Expected a Git tree containing ordinary files");
    expected.set(match[2], match[1]);
  }

  const limit = 128 * 1024 * 1024;
  const input = statSync(path);
  assert(
    input.isFile() && input.size <= limit,
    "Expected a source ZIP up to 128 MiB",
  );
  const seen = new Set();
  let bytes = 0;
  const archive = unzipSync(readFileSync(path), {
    filter({ name, originalSize }) {
      assert(!seen.has(name), "Duplicate entry in source ZIP");
      seen.add(name);
      assert(
        !name.startsWith("/") &&
          !name.includes("\\") &&
          !name.split("/").includes(".."),
        "Invalid path in source ZIP",
      );
      bytes += originalSize;
      assert(bytes <= limit, "Unpacked source exceeds 128 MiB");
      return !name.endsWith("/");
    },
  });
  const names = Object.keys(archive);
  assert(names.length, "Empty source export");
  // GitHub archives have an enclosing directory. Shipsite exports usually do not.
  const root = names[0].split("/")[0] + "/";
  const skip = names.every((name) => name.startsWith(root)) ? root.length : 0;
  const changed = [];
  for (const name of names) {
    const file = name.slice(skip);
    const data = archive[name];
    const hash = createHash("sha1")
      .update("blob " + data.length + "\0")
      .update(data)
      .digest("hex");
    if (expected.get(file) !== hash) changed.push(file);
    expected.delete(file);
  }
  const diff = [...changed, ...expected.keys()];
  assert(
    !diff.length,
    "Source export differs from HEAD in " +
      diff.length +
      " file(s), including " +
      diff.slice(0, 5).join(", "),
  );
  return names.length;
}
