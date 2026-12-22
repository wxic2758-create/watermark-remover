// Static export only. Keep Next's HTML, CSS, preloads, inline event queue and
// metadata. Replace the router and its duplicate page data on / with the
// same interactive components, before computing the CSP hashes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { build } from "esbuild";
import { transform } from "lightningcss";

const options = {
  bundle: true,
  format: "esm",
  target: "es2020",
  minify: true,
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_PRO_CHECKOUT": JSON.stringify(process.env.NEXT_PUBLIC_PRO_CHECKOUT === "1" ? "1" : ""),
    "process.env.NEXT_PUBLIC_BATCH_TEST": JSON.stringify(process.env.NEXT_PUBLIC_BATCH_TEST === "1" ? "1" : ""),
  },
  write: false,
};
const { outputFiles, metafile } = await build({
  ...options,
  entryPoints: { home: "components/native/home-client.tsx" },
  outdir: "home",
  splitting: true,
  metafile: true,
  plugins: [
    {
      name: "editor-styles",
      setup(builder) {
        // Install the editor's CSS with the lazy workbench, before it mounts.
        builder.onLoad({ filter: /(editor|logo-preview|local-batch|pro-checkout)\.css$/ }, async ({ path }) => {
          const css = transform({
            filename: path,
            code: await readFile(path),
            minify: true,
          });
          return {
            contents: `const style = document.createElement("style");
          style.textContent = ${JSON.stringify(css.code.toString())};document.head.appendChild(style)`,
          };
        });
      },
    },
  ],
});
// repair/index.ts resolves this URL relative to its own JS chunk. Give the
// worker and every chunk one immutable directory keyed by all their bytes.
const worker = await build({
  ...options,
  entryPoints: ["lib/repair/repair.worker.mjs"],
  outfile: "home/repair.worker.mjs",
});
const files = [...outputFiles, ...worker.outputFiles];
const hash = createHash("sha256");
for (const file of files) hash.update(basename(file.path)).update(file.contents);
const dir = "/_next/static/home/" + hash.digest("hex").slice(0, 16);
await mkdir(join("dist", dir), { recursive: true });
for (const file of files) await writeFile(join("dist", dir, basename(file.path)), file.contents);

// Download shared modules alongside the entry, without preloading any
// editor-only code, sample originals, ZIP encoder or sharing utilities.
function collect(file, imports) {
  for (const dependency of metafile.outputs[file].imports) {
    if (dependency.kind !== "import-statement" || imports.has(dependency.path)) continue;
    imports.add(dependency.path);
    collect(dependency.path, imports);
  }
}
const imports = new Set();
collect("home/home.js", imports);
const editor = new Set();
for (const [file, chunk] of Object.entries(metafile.outputs)) {
  if (["components/studio/Workbench.tsx", "components/studio/photos.ts"].includes(chunk.entryPoint)) {
    editor.add(file);
    collect(file, editor);
  }
}
const editorUrls = [...editor].filter((file) => !imports.has(file)).map((file) => dir + "/" + basename(file));
assert(editorUrls.length, "Missing lazy editor modules");
// Keep the picker inside the first streamed response even if a new lazy
// entry point changes how esbuild splits shared modules.
const importsBySize = [...imports].sort((first, second) =>
  metafile.outputs[second].bytes - metafile.outputs[first].bytes);
const preload = (file) => `<link rel="modulepreload" fetchpriority="low" href="${dir}/${basename(file)}"/>`;
const tags = importsBySize.slice(0, 5).map(preload).join("") +
  `<script type="module" fetchpriority="low" src="${dir}/home.js"></script>`;
const laterPreloads = importsBySize.slice(5).map(preload).join("");

const page = "dist/index.html";
const html = await readFile(page, "utf8");
const bodyFont = html.match(/url\((\/_next\/static\/media\/inter-home\.[\w-]+\.woff2)\)/)?.[1];
assert(bodyFont, "Missing mobile body font");
for (const marker of [
  'id="home-editor"',
  'id="home-challenge"',
  'id="sample-boot"',
  'class="site-header"',
  "self.__next_f.push",
]) {
  assert(html.includes(marker), "Unexpected home export, missing " + marker);
}
const home = html
  .replace(/<link\b[^>]*\bas="script"[^>]*\bhref="\/_next\/static\/chunks\/[^"]+\.js"[^>]*>/g, "")
  .replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/g, (tag, attrs, body) => {
    if (/\bsrc="\/_next\/static\/chunks\/[^"]+\.js"/.test(attrs)) return "";
    if (attrs.includes('id="_R_"') && body.includes("TURBOPACK")) return "";
    if (/^\(?self\.__next_f[.=]/.test(body)) return "";
    return tag;
  })
  .replace('id="sample-boot"', `id="sample-boot" data-editor="${editorUrls.join(" ")}"`)
  .replace(
    "</style>",
    `</style><link rel="preload" href="${bodyFont}" as="font" type="font/woff2" crossorigin="" media="(max-width:740px)"/>`,
  )
  .replace("</head>", tags + "</head>")
  .replace("</body>", laterPreloads + "</body>");
assert(!/self\.__next_f|TURBOPACK|\/_next\/static\/chunks\/[^"]+\.js"/.test(home), "Unexpected Next runtime");
assert(home.includes(tags) && home.includes('type="application/ld+json"'));
await writeFile(page, home);
console.log("Home interactive modules:", imports.size + 1, "HTML bytes:", Buffer.byteLength(home));
