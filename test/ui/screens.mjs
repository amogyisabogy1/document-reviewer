// Screenshot app screens in headless WebKit (Safari's engine) against the running server.
// Usage: node test/ui/screens.mjs [outDir] [name=#/route ...]   (defaults: every main screen)
// Also fails loudly on any page error, so it doubles as a visual smoke test.
import { mkdirSync } from "node:fs";
import { webkit } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:5180/";
const out = process.argv[2] ?? "data/screens";
const args = process.argv.slice(3);
const screens = args.length ? args.map((a) => a.split("=")) : [
  ["01-run-a-review", "#/"],
  ["02-launch-cmc", "#/launch/cmc-excipients-eu-epar-test"],
  ["03-reviews", "#/reviews"],
  ["04-review-excipients", "#/reviews/cmc-excipient-grade-justification-guidan-3231b3"],
  ["05-review-letters", "#/reviews/ha-letter-commitments-120-fda-complete-r-fb313b"],
  ["06-source-viewer", "#/reviews/cmc-excipient-grade-justification-guidan-3231b3/runs/3878dd2f-fced-43dd-a31a-8c1d0cf795ad/source/UP-VERQUVO-QUALITY%3A%3Ahypromellose%202910/grade"],
  ["06b-review-stability", "#/reviews/stability-6-questions-across-15-protocol-a3770e"],
  ["07-templates", "#/templates"],
  ["08-template-builder", "#/templates/new"],
];

mkdirSync(out, { recursive: true });
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
for (const [name, route] of screens) {
  await page.goto(BASE + route, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const file = `${out}/${name}.png`;
  await page.screenshot({ path: file, fullPage: true });
  console.log(file);
}
await browser.close();
if (errors.length) { console.error("PAGE ERRORS:\n" + errors.join("\n")); process.exit(1); }
