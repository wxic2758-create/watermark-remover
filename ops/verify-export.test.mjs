import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { verifyExport } from "./verify-export.mjs";

test("release exports match the complete committed tree", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wmrn-export-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "source.zip");
  const archive = execFileSync("git", ["archive", "--format=zip", "HEAD"], {
    maxBuffer: 128 * 1024 * 1024,
  });
  const files = unzipSync(archive, {
    filter: ({ name }) => !name.endsWith("/"),
  });
  const put = (content) => writeFileSync(file, zipSync(content, { level: 0 }));
  const entries = Object.entries(files);

  writeFileSync(file, archive);
  assert.equal(verifyExport(file), entries.length);
  put(
    Object.fromEntries(
      entries.map(([path, data]) => ["repo-main/" + path, data]),
    ),
  );
  assert.equal(verifyExport(file), entries.length);

  const prefixed = Object.fromEntries(
    entries.map(([path, data]) => ["repo-main/" + path, data]),
  );
  prefixed["repo-main/worker.mjs"] = Uint8Array.from(files["worker.mjs"]);
  prefixed["repo-main/worker.mjs"][0] ^= 1;
  put(prefixed);
  assert.throws(
    () => verifyExport(file),
    (err) => err.message.includes("worker.mjs"),
  );

  // Preserve file count and size to catch comparisons that only inspect metadata.
  for (const name of ["worker.mjs", "public/demo/input.webp"]) {
    const changed = files[name].slice();
    changed[0] ^= 1;
    put({ ...files, [name]: changed });
    assert.throws(
      () => verifyExport(file),
      (err) => err.message.includes(name),
    );
  }
  const incomplete = { ...files };
  delete incomplete["app/layout.tsx"];
  put(incomplete);
  assert.throws(() => verifyExport(file), /app\/layout\.tsx/);

  put({ ...files, "unexpected.txt": strToU8("extra") });
  assert.throws(() => verifyExport(file), /unexpected\.txt/);
  put({ "../escape": strToU8("invalid") });
  assert.throws(() => verifyExport(file), /Invalid path/);
  put({});
  assert.throws(() => verifyExport(file), /Empty source/);
});
