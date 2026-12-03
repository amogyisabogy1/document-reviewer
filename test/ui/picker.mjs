// Regression test for the document picker: every way of clicking must toggle exactly once.
import { webkit } from "playwright";
const b = await webkit.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
await p.goto("http://127.0.0.1:5180/#/launch/cmc-excipients-eu-epar-test", { waitUntil: "networkidle" }); await p.waitForTimeout(800);
await p.getByRole("button", { name: "Choose from the library" }).click(); await p.waitForTimeout(300);
const n = async () => Number((await p.locator("text=/\\d+ selected/").first().textContent()).split(" ")[0]);
const rows = p.locator("[role=option][data-doc]");
// Click where a person would: at the element's on-screen position, whatever is on top receives it.
const clickAt = async (loc) => { const bb = await loc.boundingBox(); await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); };
const steps = [
  ["click row 1", () => rows.nth(0).click(), 1],
  ["click on the checkbox of row 2", () => clickAt(rows.nth(1).locator("label")), 2],
  ["click on the checkbox of row 3", () => clickAt(rows.nth(2).locator("label")), 3],
  ["click row 1 again (unselect)", () => rows.nth(0).click(), 2],
  ["keyboard Space on row 4", async () => { await rows.nth(3).focus(); await p.keyboard.press("Space"); }, 3],
  ["Select all", () => p.getByText(/^Select all \d+$/).click(), await rows.count()],
  ["Select all again (clear)", () => p.getByText(/^Select all \d+$/).click(), 0],
];
let ok = true;
for (const [name, act, want] of steps) { await act(); await p.waitForTimeout(150); const got = await n(); const pass = got === want; ok &&= pass; console.log(`${pass ? "✓" : "✗"} ${name}: ${got} selected (expected ${want})`); }
await rows.nth(0).click(); await rows.nth(1).click();
console.log("Continue button:", (await p.locator("button:has-text('Continue')").textContent()).trim());
if (errs.length) { ok = false; console.log("page errors:", errs); }
await b.close(); process.exit(ok ? 0 : 1);
