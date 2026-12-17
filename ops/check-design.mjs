// Called by Wrangler before packaging. No update or approval mode.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { exportedDesign, renderedDesign } from "./design.mjs";

const baseline = "1b48c6274c023d99f4284147b8f0a6bf682b19e5";
const site = "https://watermarkremovernow.com";
const read = (path) => readFileSync(path, "utf8");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const approved = JSON.parse(
  read(new URL("./design-baseline.json", import.meta.url)),
);

function compare(group, actual) {
  for (const [area, value] of Object.entries(approved[group])) {
    assert.equal(
      actual[area],
      value,
      "Design differs from the approved release in " + group + " / " + area,
    );
  }
}

try {
  git("merge-base", "--is-ancestor", baseline, "HEAD");
  const changed = git(
    "diff",
    "--name-only",
    baseline,
    "--",
    "*.css",
    "*.woff",
    "*.woff2",
    "app/fonts.ts",
    "app/icon.svg",
    "public/brand",
    "public/favicon.svg",
    "public/apple-touch-icon.png",
  );
  assert(
    !changed,
    "Protected styles, fonts or brand assets changed in " + changed,
  );
  compare("files", exportedDesign());

  const config = JSON.parse(read("lib/site-config.json"));
  assert.equal(config.domain, "watermarkremovernow.com");
  const original = JSON.parse(git("show", baseline + ":lib/site-config.json"));
  const pages = new Set(config.routes.map((r) => r.path));
  for (const { path } of original.routes)
    assert(pages.has(path), "Missing live route " + path);
  const marker = execFileSync(
    process.execPath,
    ["ops/check-release.mjs", "--marker"],
    { encoding: "utf8" },
  ).trim();
  for (const path of pages) {
    const html = read("dist" + path + "index.html");
    assert(
      html.includes('name="shipsite-version" content="' + marker + '"'),
      "Wrong build for " + path,
    );
    assert(
      html.includes('rel="canonical" href="' + site + path + '"'),
      "Wrong canonical for " + path,
    );
  }
  const measurements = await renderedDesign();
  for (const engine of ["chromium", "webkit"])
    compare(engine, measurements[engine]);
  console.log(
    "WatermarkRemoverNow design passed",
    marker,
    pages.size,
    "routes, desktop and mobile",
  );
} catch (error) {
  console.error("WatermarkRemoverNow release blocked.", error.message);
  console.error(
    "Resolve the mismatch. Send design changes to the owner before replacing any reference.",
  );
  process.exitCode = 1;
}
