// Run with node scripts/render-icons.mjs after changing the vector mark.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const source = new URL("../src/lib/assets/tomte.svg", import.meta.url);
const output = new URL("../static/north/", import.meta.url);
await mkdir(output, { recursive: true });

const svg = await readFile(source, "base64");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const page = await browser.newPage();
  const icons = [
    ["favicon-16.png", 16],
    ["favicon-32.png", 32],
    ["apple-touch-icon.png", 180, 0.84],
    ["icon-192.png", 192],
    ["icon-512.png", 512],
    ["icon-maskable-512.png", 512, 0.76],
  ];
  for (const [file, size, scale = 1] of icons) {
    const png = await page.evaluate(
      async ({ size, scale, svg }) => {
        const mark = new Image();
        mark.src = "data:image/svg+xml;base64," + svg;
        await mark.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (scale < 1) {
          ctx.fillStyle = "#161a1f";
          ctx.fillRect(0, 0, size, size);
        }
        const inset = Math.round((size * (1 - scale)) / 2);
        const side = size - 2 * inset;
        ctx.drawImage(mark, inset, inset, side, side);
        return canvas.toDataURL().split(",")[1];
      },
      { size, scale, svg },
    );
    await writeFile(new URL(file, output), Buffer.from(png, "base64"));
  }
} finally {
  await browser.close();
}
