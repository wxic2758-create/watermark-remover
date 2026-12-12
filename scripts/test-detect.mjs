/**
 * Run with node scripts/test-detect.mjs. Optional extra checks:
 * DETECT_BROWSERS=chromium,webkit DETECT_SWEEP=1 DETECT_STRESS=1
 * All photos and modules are local, with no app server or external requests.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launch } from "./browser.mjs";
import ts from "typescript";

const asset = (path) => readFileSync(new URL("../" + path, import.meta.url));
const url = (src) => "data:text/javascript;base64," + Buffer.from(src).toString("base64");
const compile = (name) =>
  ts.transpileModule(asset("lib/repair/" + name + ".ts").toString(), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
const trace = url(compile("trace"));
const detect = url(compile("detect").replace(/['"]\.\/trace['"]/, JSON.stringify(trace)));
const photos = Object.fromEntries(
  ["van", "pet", "studio", "summit"].map((id) => [
    id,
    "data:image/webp;base64," + asset("public/samples/" + id + ".webp").toString("base64"),
  ]),
);

for (const name of (process.env.DETECT_BROWSERS || "chromium").split(",")) {
  const browser = await launch(name);
  try {
    const page = await browser.newPage();
    const out = await page.evaluate(
      async ({ photos, trace, detect, neg, stress }) => {
        const { traceText } = await import(trace);
        const { findCornerText } = await import(detect);
        const img = async (src) => {
          const i = new Image();
          i.src = src;
          await i.decode();
          return i;
        };
        const canvas = (w, h) => {
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          return c.getContext("2d", { willReadFrequently: true });
        };
        const out = [];
        // Include non-photographic controls the geometry filter might confuse with dates.
        const control = canvas(800, 500);
        function negative(name) {
          out.push({ name, id: "synthetic", box: findCornerText(control.canvas) });
        }
        negative("transparent");
        control.fillStyle = "#567891";
        control.fillRect(0, 0, 800, 500);
        negative("flat");
        control.fillStyle = "#fff";
        for (let x = 20; x < 330; x += 17) control.fillRect(x, 24, 9, 35);
        negative("bars");
        control.strokeStyle = "#fff";
        control.lineWidth = 4;
        for (let x = 530; x < 770; x += 24) {
          control.beginPath();
          control.arc(x, 452, 8, 0, Math.PI * 2);
          control.stroke();
        }
        negative("rings");
        control.fillStyle = "#456";
        control.fillRect(0, 0, 800, 500);
        control.fillStyle = "#fff";
        control.font = "bold 30px monospace";
        control.fillText("2024-07-18", 300, 252);
        negative("center");
        const noise = control.createImageData(800, 500);
        let seed = 93759;
        for (let i = 0; i < noise.data.length; i++)
          noise.data[i] = i % 4 === 3 ? 255 : (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
        control.putImageData(noise, 0, 0);
        negative("noise");
        control.canvas.width = control.canvas.height = 0;

        for (const [id, src] of Object.entries(photos)) {
          const bg = await img(src);
          const W = bg.width,
            H = bg.height;
          const ctx = canvas(W, H),
            ink = canvas(W, H);
          function measure(name, marks) {
            const t = performance.now();
            const box = findCornerText(ctx.canvas);
            const ms = Math.round(performance.now() - t);
            const r = { id, name, ms, box };
            if (
              box &&
              (!Object.values(box).every(Number.isInteger) ||
                box.x < 0 ||
                box.y < 0 ||
                box.width < 1 ||
                box.height < 1 ||
                box.x + box.width > W ||
                box.y + box.height > H ||
                box.width * box.height > 1500000)
            ) {
              throw new Error("Bad bounds on " + name);
            }
            if (marks.length) {
              const mask = box
                ? traceText(ctx.getImageData(box.x, box.y, box.width, box.height).data, box.width, box.height)
                : null;
              const hits = [];
              for (const mark of marks) {
                const { x, y, width, height } = mark;
                const alpha = ink.getImageData(x, y, width, height).data;
                let all = 0,
                  hit = 0;
                for (let j = 0; j < height; j++)
                  for (let i = 0; i < width; i++) {
                    const idx = (j * width + i) * 4 + 3;
                    all += alpha[idx];
                    if (
                      !mask ||
                      x + i < box.x ||
                      y + j < box.y ||
                      x + i >= box.x + box.width ||
                      y + j >= box.y + box.height
                    )
                      continue;
                    if (mask[(y + j - box.y) * box.width + x + i - box.x]) hit += alpha[idx];
                  }
                hits.push(all ? hit / all : 0);
              }
              r.cov = Math.max(...hits);
              r.target = true;
            }

            out.push(r);
          }
          function blank() {
            ctx.drawImage(bg, 0, 0);
            ink.clearRect(0, 0, W, H);
          }
          const add = (text, size, corner, color, font = "bold monospace", preset = null) => {
            const ff = font.replace(" ", " " + size + "px ");
            ctx.font = ink.font = ff;
            const ext = ctx.measureText(text);
            const x = preset ? preset[0] : Math.round(corner % 2 ? W * 0.966 - ext.width : W * 0.034);
            const y = preset ? preset[1] : Math.round(corner < 2 ? H * 0.035 + size * 0.8 : H * 0.965);
            ctx.shadowBlur = 4;
            ctx.shadowOffsetY = 1;
            ctx.shadowColor = "#0005";
            ctx.fillStyle = ink.fillStyle = color;
            ctx.fillText(text, x, y);
            ink.fillText(text, x, y);
            ctx.shadowColor = "transparent";
            return {
              x: Math.floor(x - 3),
              y: Math.floor(y - size) - 1,
              width: Math.ceil(ext.width) + 6,
              height: Math.ceil(size * 1.36),
            };
          };
          async function run(name, marks) {
            measure(name, marks);
            const compressed = await img(ctx.canvas.toDataURL("image/jpeg", 0.79));
            ctx.drawImage(compressed, 0, 0);
            measure(name + "-jpg", marks);
          }
          blank();
          await run("clean", []);
          if (neg)
            for (let i = 0; i < 80; i++) {
              const s = 1.25 + (i % 7) * 0.177;
              const w = Math.floor(W / s),
                h = Math.floor(H / s);
              ctx.drawImage(bg, (i * 373 + 47) % (W - w), (i * 127 + 37) % (H - h), w, h, 0, 0, W, H);
              measure("crop" + i, []);
            }
          blank();
          await run("ui-date", [
            add("08.16.2024", Math.round(W * 0.029), 3, "#ffef8e", "bold monospace", [W * 0.74, H * 0.88]),
          ]);
          blank();
          await run("ui-text", [
            add("SAMPLE", Math.round(W * 0.051), 0, "#ffffffcf", "bold Arial, sans-serif", [
              W * 0.075,
              H * 0.18,
            ]),
          ]);

          for (const [key, col, text, font, size] of [
            ["white", "#ffffff", "2024-04-16", "bold monospace", 30],
            ["pale", "#ffffff99", "2024-04-16", "bold monospace", 30],
            ["dark", "#000000dd", "2024-04-16", "bold monospace", 30],
            ["gold", "#ffbb36", "2024-04-16", "bold monospace", 30],
            ["small", "#ffef8e", "11/02/2018", "bold Arial", 20],
            ["label", "#ffffffdf", "PHOTO", "bold Arial", 48],
            ["test", "#ffffffdf", "TEST", "bold Arial", 48],
            ["demo", "#ffffffdf", "DEMO", "bold Arial", 48],
          ]) {
            for (let corner = 0; corner < 4; corner++) {
              blank();
              measure(key + "-" + corner, [add(text, size, corner, col, font)]);
            }
          }
          blank();
          await run("mix", [
            add("08.16.2024", 34, 3, "#ffef8e"),
            add("SAMPLE", 50, 0, "#ffffffcf", "bold Arial"),
          ]);
        }
        const sizes = [
          [360, 240],
          [789, 1327],
          [1920, 1080],
        ];
        if (stress) sizes.push([4608, 3456]);
        const image = await img(photos.studio);
        for (const [w, h] of sizes) {
          const g = canvas(w, h);
          g.drawImage(image, 0, 0, w, h);
          const size = Math.round(w * 0.042);
          g.fillStyle = "#ffba43";
          g.textAlign = "right";
          g.font = "bold " + size + "px monospace";
          g.shadowColor = "#0006";
          g.shadowBlur = 2;
          const x = Math.round(0.95 * w),
            y = Math.round(0.96 * h);
          g.fillText("2024-11-03", x, y);
          const start = performance.now();
          const box = findCornerText(g.canvas);
          const ms = Math.round(performance.now() - start);
          const inside =
            box &&
            box.x < x - w * 0.2 &&
            box.x + box.width >= x - size * 0.2 &&
            box.y < y - size * 0.5 &&
            box.y + box.height >= y;
          out.push({ id: "scale", name: w + " x " + h, ms, box, inside });
          g.canvas.width = g.canvas.height = 0;
        }
        return out;
      },
      {
        photos,
        trace,
        detect,
        neg: process.env.DETECT_SWEEP === "1",
        stress: process.env.DETECT_STRESS === "1",
      },
    );
    const controls = out.filter((r) => !r.target && r.id !== "scale");
    const falsePositives = controls.filter((r) => r.box);
    console.log(name, "unmarked controls", controls.length, "false positives", falsePositives.length);
    assert.deepEqual(falsePositives, []);
    const positives = out.filter((r) => r.target);
    for (const [title, pick, limit] of [
      ["sample", (r) => r.name.startsWith("ui-"), 0.93],
      ["mixed", (r) => r.name.startsWith("mix"), 0.875],
      ["corner", (r) => !r.name.startsWith("ui-") && !r.name.startsWith("mix"), 0.75],
    ]) {
      const group = positives.filter(pick);
      const found = group.filter((r) => r.box);
      const mean = found.reduce((sum, r) => sum + r.cov, 0) / found.length;
      const min = Math.min(...found.map((r) => r.cov));
      console.log(
        name,
        title,
        found.length,
        "of",
        group.length,
        "accepted, mean ink coverage",
        (mean * 100).toFixed(2) + "%, minimum",
        (min * 100).toFixed(2) + "%",
      );
      assert.ok(found.length / group.length >= limit, "Too few detected " + title + " labels");
      assert.ok(mean > 0.98 && min > 0.88, JSON.stringify(found.filter((r) => r.cov < 0.95)));
    }
    const ms = out
      .filter((r) => r.ms !== undefined && r.id !== "scale")
      .map((r) => r.ms)
      .sort((a, b) => a - b);
    console.log(
      name,
      "1280 x 960 search time (ms), p50",
      ms[Math.floor(ms.length * 0.5)],
      "p95",
      ms[Math.floor(ms.length * 0.95)],
    );
    for (const r of out.filter((r) => r.id === "scale")) {
      console.log(name, r.name, r.ms + "ms", r.box);
      assert.ok(r.inside, "Missing or partial date " + r.name);
    }
  } finally {
    await browser.close();
  }
}
