// Optional local Lighthouse pass. Use an installed Lighthouse CLI or set
// LIGHTHOUSE_BIN. This never deploys the site or sends visits to analytics.
import { serve } from "./local-site.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile } from "node:fs/promises";
const { server, baseURL } = await serve(0, { productionHeaders: true });
const dir = ".cache/performance";
try {
  await mkdir(dir, { recursive: true });
  const output = [];
  for (const [index, preset] of ["mobile", "mobile", "mobile", "desktop"].entries()) {
    const file = dir + "/" + preset + "-" + (index + 1) + ".json";
    await promisify(execFile)(
      process.env.LIGHTHOUSE_BIN || "lighthouse",
      [
        baseURL + "/",
        "--chrome-flags=--headless --disable-background-networking --no-first-run",
        "--quiet",
        "--output=json",
        "--output-path=" + file,
        ...(preset === "desktop" ? ["--preset=desktop"] : []),
      ],
      { timeout: 120000, maxBuffer: 16000000 },
    );
    const { categories, audits, lighthouseVersion } = JSON.parse(await readFile(file, "utf8"));
    const scores = Object.fromEntries(
      ["performance", "accessibility", "best-practices", "seo"].map((k) => [
        k,
        Math.round(categories[k].score * 100),
      ]),
    );
    const metric = (id) => audits[id].displayValue;
    output.push({
      preset,
      lighthouseVersion,
      ...scores,
      LCP: metric("largest-contentful-paint"),
      CLS: metric("cumulative-layout-shift"),
      TBT: metric("total-blocking-time"),
      KiB: Math.round(audits["total-byte-weight"].numericValue / 1024),
    });
  }
  console.table(output);
} finally {
  server.close();
}
