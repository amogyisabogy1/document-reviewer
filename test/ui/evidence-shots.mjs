// Screenshot a review page with one evidence panel open.
// Usage: node test/ui/evidence-shots.mjs <outName> <reviewId> <cell text to click> [<outName> <reviewId> <text> ...]
import { mkdirSync } from "node:fs";
import { webkit } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:5180/";
const out = "data/screens";
const args = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
for (let i = 0; i < args.length; i += 3) {
  const [name, reviewId, text] = args.slice(i, i + 3);
  await page.goto(`${BASE}#/reviews/${reviewId}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: false });
  // Only ever click an answer cell on the review page: never a cell holding a button (the reviews list has
  // Delete buttons in its rows), and never when the review page did not load.
  if (!page.url().includes(`#/reviews/${reviewId}`) || !(await page.getByText("Documents and questions").count())) {
    console.error(`${name}: review page did not load; nothing clicked`);
    continue;
  }
  const cell = page.locator("td:not(:has(button)):not(:has(a))", { hasText: text }).first();
  if (await cell.count()) {
    await cell.scrollIntoViewIfNeeded();
    await cell.click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${out}/${name}-evidence.png`, fullPage: false });
  } else console.error(`${name}: no cell with "${text}"`);
  console.log(`${out}/${name}.png`);
}
await browser.close();
if (errors.length) { console.error("PAGE ERRORS:\n" + errors.join("\n")); process.exit(1); }
