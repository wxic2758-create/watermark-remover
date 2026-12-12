// Generate responsive, display-only files. Never downsample editor inputs.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
const previews = {};
const placeholders = {};
await mkdir("public/preview", { recursive: true });
for (const [name, path] of Object.entries({
  before: "demo/before",
  after: "demo/after",
  van: "samples/van",
  summit: "samples/summit",
  pet: "samples/pet",
  studio: "samples/studio",
})) {
  const source = await readFile("public/" + path + ".webp");
  const demo = path.startsWith("demo/");
  // Keep the entire first frame visible while the real images download.
  const tiny = await sharp(source)
    .resize({ width: demo ? 80 : 32 })
    .webp({ quality: demo ? 35 : 42, effort: 5 })
    .toBuffer();
  placeholders[name] = "data:image/webp;base64," + tiny.toString("base64");
  const sizes = demo ? [408, 704, 960] : name === "summit" ? [416, 704, 960] : [416];
  const out = {};
  for (const width of sizes) {
    const data = await sharp(source)
      .resize({ width })
      .webp({ quality: demo ? 76 : 73, effort: 5, smartSubsample: true })
      .toBuffer();
    const digest = createHash("sha256").update(data).digest("hex").slice(0, 10);
    const url = "/preview/" + name + "-" + width + "." + digest + ".webp";
    await writeFile("public" + url, data);
    out[width] = url;
    console.log(name, width, Math.round(data.length / 1024) + " KiB");
  }
  previews[name] = out;
  if (demo) {
    const avif = {};
    // Match the 612px desktop slot and common 3x phones without lowering
    // quality or removing the full-width option for larger displays.
    for (const width of [408, 612, 704, 960, 1080, 1168, 1280]) {
      // Keep existing content hashes and long-lived browser cache entries.
      const effort = [612, 1080, 1168].includes(width) ? 8 : 5;
      const data = await sharp(source)
        .resize({ width })
        .avif({ quality: width >= 960 ? 61 : 55, effort, chromaSubsampling: "4:2:0" })
        .toBuffer();
      const digest = createHash("sha256").update(data).digest("hex").slice(0, 10);
      const url = "/preview/" + name + "-" + width + "." + digest + ".avif";
      await writeFile("public" + url, data);
      avif[width] = url;
    }
    previews[name + "Avif"] = avif;
  }
}
await writeFile("lib/previews.json", JSON.stringify(previews, null, 2) + "\n");
await writeFile("lib/placeholders.json", JSON.stringify(placeholders, null, 2) + "\n");
