import { existsSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import puppeteer, { type Browser } from "puppeteer-core";

/*
 * The client's page as a PDF file: a headless Chrome opens the same page the link opens and saves it with the
 * print rules of globals.css (work plan: one slide per page) and forms.css (a form: A4).
 */

/** Unpacked once per server instance; two requests at the same time must not unpack over each other. */
let packed: Promise<{ executablePath: string; args: string[] }> | null = null;

function chrome() {
  packed ??= (async () => {
    if (process.env.VERCEL) {
      const { default: chromium } = await import("@sparticuz/chromium");
      const executablePath = await chromium.executablePath();
      // The server has almost no fonts. This one covers arrows and symbols the page's own fonts lack ("→", "✓").
      await mkdir("/tmp/fonts", { recursive: true });
      await copyFile(path.join(process.cwd(), "assets/fonts/DejaVuSans.ttf"), "/tmp/fonts/DejaVuSans.ttf").catch((e) => console.warn("pdf font", e));
      return { executablePath, args: chromium.args };
    }
    // Local development: the Chrome or Edge that is already installed.
    const found = [
      process.env.CHROME_PATH,
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/usr/bin/google-chrome",
    ].find((p) => p && existsSync(p));
    if (!found) throw new Error("Chrome not found; set CHROME_PATH");
    return { executablePath: found, args: [] };
  })().catch((e) => {
    packed = null; // the next request tries again
    throw e;
  });
  return packed;
}

export async function pagePdf(url: string): Promise<Uint8Array<ArrayBuffer>> {
  let browser: Browser | null = null;
  try {
    browser = await puppeteer.launch({ ...(await chrome()), headless: "shell" });
    const page = await browser.newPage();
    // Print layout from the start, so the text boxes of the slides are measured at the size they are printed in.
    await page.emulateMediaType("print");
    await page.setViewport({ width: 1920, height: 1080 });
    const res = await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    if (!res?.ok()) throw new Error(`page answered ${res?.status()}`);
    await page.waitForFunction(
      () => {
        // The slides show only once they are measured; a form is there from the first byte.
        const slides = [...document.querySelectorAll<HTMLElement>(".slide")];
        return slides.length ? slides.every((s) => s.style.visibility === "visible") : !!document.querySelector(".fdoc");
      },
      { timeout: 15_000 },
    );
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    return new Uint8Array(await page.pdf({ printBackground: true, preferCSSPageSize: true, timeout: 30_000 }));
  } finally {
    await browser?.close().catch(() => {});
  }
}
