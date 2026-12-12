// Rebuild the page previews from bundled fonts, the brand mark and public samples.
// There is no live browser, user image or analytics endpoint in this render.
import { readFile } from "node:fs/promises";
import { launch } from "./browser.mjs";
import sharp from "sharp";
const cards = [
  [
    "",
    "Remove",
    "watermarks",
    "Free, full-size photo repair.<br>Right in your browser.",
    "demo/after",
    "A closer look",
  ],
  [
    "-batch",
    "One mark,",
    "one album.",
    "Reuse a selection on 12 photos.<br>Save them together in a ZIP.",
    "samples/van",
    "Batch editor",
  ],
  [
    "-date",
    "Keep the",
    "moment.",
    "Remove a camera date stamp.<br>Keep a full-size photo.",
    "samples/summit",
    "Date stamp guide",
  ],
  [
    "-lab",
    "Photo",
    "repair lab.",
    "See how four textures respond<br>to two different selections.",
    "samples/studio",
    "8 repairs, 4 scenes",
  ],
  [
    "-spot",
    "Spot the",
    "stamp.",
    "Find the hidden star.<br>Can you beat my time?",
    "samples/pet",
    "A photo challenge",
  ],
];
async function data(path, type) {
  return "data:" + type + ";base64," + (await readFile(path)).toString("base64");
}
const mark = await data("public/brand/logo.svg", "image/svg+xml");
const font = await data(
  "node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2",
  "font/woff2",
);
const hand = await data("node_modules/@fontsource/caveat/files/caveat-latin-600-normal.woff2", "font/woff2");
const photo = (src) => data("public/" + src + ".webp", "image/webp");
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
  await page.route("http*/**", (r) => r.abort());
  for (const [key, title, line, copy, src, note] of cards) {
    const reel =
      key === "-batch"
        ? `<img class="back one" src="${await photo("samples/pet")}"><img class="back two" src="${await photo("samples/summit")}">`
        : "";
    const extras =
      key === "-spot"
        ? '<div class="star">✦</div>'
        : key === "-lab"
          ? '<span class="trace">2024-07-18</span>'
          : key
            ? '<div class="date">08.16.2024</div>'
            : `<img class="old" src="${await photo("demo/before")}"><i></i><b>Before</b><b>After</b>`;
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>
   @font-face{font-family:Manrope;src:url('${font}');font-weight:200 800}
   @font-face{font-family:Hand;src:url('${hand}');font-weight:600}
   *{box-sizing:border-box}
   body{margin:0;padding:56px 62px;background:#fbfaf7;color:#191917;font:700 26px Manrope;letter-spacing:-1px}
   header{display:flex;align-items:center;font-weight:800;letter-spacing:-1.5px}
   header img{width:46px;margin-right:9px}
   span{color:#f4511e}
   h1{font:800 84px/1.06 Manrope;letter-spacing:-5.5px;margin:70px 0 30px -5px}
   p{font:590 27px/1.46 Manrope;color:#514f47;margin:0}
   main{position:absolute;right:60px;top:99px;width:570px;height:428px}
   main:before{content:'';position:absolute;inset:-36px -38px -38px 40%;background:radial-gradient(#caa583 1.3px,transparent 1.4px) 0 0/17px 17px;opacity:.56}
   article,.back{position:absolute;inset:0;overflow:hidden;border-radius:28px;box-shadow:0 20px 45px #42332129}
   main img{width:100%;height:100%;object-fit:cover;display:block}
   .old{position:absolute;inset:0;clip-path:inset(0 51% 0 0)}
   i{position:absolute;left:49%;top:0;height:100%;width:3px;background:white}
   i:after{content:'‹ ›';position:absolute;top:50%;left:50%;background:white;transform:translate(-50%,-50%);border-radius:50%;width:56px;height:56px;text-align:center;font:500 36px/52px Arial;box-shadow:0 3px 9px #0003}
   b{position:absolute;top:20px;right:20px;background:#14161cbb;color:white;font:700 16px Manrope;padding:8px 17px;border-radius:24px;letter-spacing:0}
   b:first-of-type{left:20px;right:auto}
   small{position:absolute;bottom:-48px;right:36px;font:600 35px/1 Hand;color:#403f3b;transform:rotate(-4deg);letter-spacing:0}
   .star,.date,.trace{position:absolute;font:bold 31px monospace;color:#fff4a2;right:32px;bottom:41px;text-shadow:0 2px 5px #1f231dc7}
   .trace{left:22%;top:36%;right:auto;bottom:auto;font-size:34px;outline:3px dashed #fff;outline-offset:9px;border-radius:4px;background:#cc451949}
   .star{left:18%;top:20%;color:#fff;font-size:45px}
   .back{border:6px solid white}
   .one{transform:rotate(-8deg) translate(-32px,5px)}
   .two{transform:rotate(8deg) translate(15px,0)}
   main:has(.back){width:503px;height:377px;right:87px;top:130px}
   main:has(.back) article{border:6px solid white}
   main:has(.back) small{bottom:-70px}
  </style><header><img src="${mark}">WatermarkRemover<span>Now</span></header>
  <h1>${title}<br><span>${line}</span></h1><p>${copy}</p>
  <main>${reel}<article><img src="${await photo(src)}">${extras}</article><small>${note}</small></main>`);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, (image) => image.decode()));
    });
    const file = "public/share" + key + ".jpg";
    const info = await sharp(await page.screenshot())
      .resize(1200, 630)
      .jpeg({ quality: 93, mozjpeg: true, chromaSubsampling: "4:4:4" })
      .toFile(file);
    console.log(file, info.size);
  }
} finally {
  await browser.close();
}
