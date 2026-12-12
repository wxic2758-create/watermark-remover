// Capture the real exported UI using public demo files only.
import { mkdir } from "node:fs/promises";
import { launch } from "./browser.mjs";
import { serve } from "./local-site.mjs";
const path = "docs/previews/";
await mkdir(path, { recursive: true });
const { server, baseURL } = await serve();
const browser = await launch();
const errors = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function page(url, mobile = false) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 400) errors.push(res.url() + " " + res.status());
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("http") && !url.startsWith(baseURL + "/")) {
      errors.push(url);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(baseURL + url, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(180);
  return page;
}
async function capture(p, name, fullPage = false) {
  await p.evaluate(async () => {
    const images = Array.from(document.images).filter((img) => img.getBoundingClientRect().width > 0);
    for (const img of images) img.loading = "eager";
    await Promise.all(images.map((img) => img.decode()));
    await document.fonts.ready;
  });
  await p.mouse.move(1, 1);
  await p.waitForTimeout(260);
  if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
    throw Error("Overflow on " + name);
  await p.screenshot({
    path: path + name + ".jpg",
    type: "jpeg",
    quality: 93,
    animations: "disabled",
    fullPage,
  });
  console.log(name);
}
try {
  const home = await page("/");
  await capture(home, "desktop");
  await capture(home, "homepage", true);
  await home.locator("button[data-sample=van]").click();
  await home.locator("canvas[data-paint]").waitFor();
  await capture(home, "editor");
  await button(home, "Remove").click();
  await button(home, "Compare").click();
  await home.locator(".stage .compare input").waitFor();
  await capture(home, "comparison");
  await button(home, "Changes").click();
  await home.getByText(/of pixels changed/).waitFor();
  await capture(home, "change-map");
  await button(home, "Result").click();
  await home.locator(".panel-name button").click();
  await button(home, "My card").click();
  await home.locator(".caption-select select").selectOption("The view I remember.");
  await home.locator(".share-preview").waitFor();
  await capture(home, "share-card");
  await home.close();
  const mobile = await page("/", true);
  await capture(mobile, "mobile");
  await mobile.locator("button[data-sample=van]").tap();
  await mobile.locator("canvas[data-paint]").waitFor();
  await capture(mobile, "mobile-editor");
  await mobile.close();
  const batch = await page("/batch-watermark-remover/");
  await capture(batch, "batch-guide");
  await button(batch, "Try a sample batch").click();
  await button(batch, "Apply to batch").click();
  await button(batch, "Find per photo").click();
  await button(batch, "Repair 3 photos").waitFor();
  await capture(batch, "batch-check");
  await button(batch, "Repair 3 photos").click();
  await button(batch, "Download ZIP (3)").waitFor();
  await capture(batch, "batch-result");
  await batch.close();
  const lab = await page("/repair-lab/");
  await capture(lab, "lab", true);
  await lab.locator('a[href="/#demo=lab-studio"]').click();
  await button(lab, "Trace text in box").click();
  await button(lab, "Remove").click();
  await lab.locator("[data-lab-score]").waitFor();
  await lab.waitForFunction(() => {
    const { top, bottom } = document.querySelector("[data-lab-score]").getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight;
  });
  await capture(lab, "lab-score");
  await lab.close();
  const date = await page("/remove-date-stamp/");
  await capture(date, "date-guide");
  await date.close();
  const friend = await page("/spot-the-stamp/#spot=pet&ms=2900&p=1", true);
  await friend.getByText(/2.90s/).waitFor();
  await capture(friend, "challenge");
  await button(friend, "Start challenge").tap();
  await friend.waitForFunction(() => parseFloat(document.querySelector(".clock").textContent) > 2.23);
  await button(friend, "Remove hidden star").tap();
  await button(friend, "Challenge a friend").tap();
  await button(friend, "Make a QR invite card").tap();
  await friend.locator(".share-preview").waitFor();
  await capture(friend, "invite");
  await friend.close();
  if (errors.length) throw new Error(JSON.stringify(errors));
} finally {
  await browser.close();
  server.close();
}
