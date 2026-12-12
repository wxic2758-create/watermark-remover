import { chromium, webkit, firefox } from "@playwright/test";
import { existsSync } from "node:fs";

export async function launch(name = "chromium") {
  const browser = { chromium, webkit, firefox }[name];
  if (!browser) throw new Error("Unknown browser " + name);
  // Headless Shell is a separate install from browser.executablePath().
  try {
    return await browser.launch();
  } catch (error) {
    if (
      name === "chromium" &&
      error.message.includes("Executable doesn't exist") &&
      existsSync("/Applications/Google Chrome.app")
    ) {
      return chromium.launch({ channel: "chrome" });
    }
    throw error;
  }
}
