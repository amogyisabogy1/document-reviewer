// Library picker, driven by keyboard only (works where headless mouse clicks do not): open the library, select all,
// filter, select all matching, clear. Screenshots to data/screens/picker-*.png.
import { webkit } from "playwright";
const B = process.env.BASE ?? "http://127.0.0.1:5180/";
const b = await webkit.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
let ok = true; const check = (n, c) => { ok &&= !!c; console.log(`${c ? "✓" : "✗"} ${n}`); };
const press = async (loc, key) => { await loc.focus(); await p.keyboard.press(key); await p.waitForTimeout(250); };
const count = async () => Number((await p.locator("text=/\\d+ selected/").first().textContent()).split(" ")[0]);
await p.goto(B + "#/launch/cmc-excipients-eu-epar-test", { waitUntil: "networkidle" }); await p.waitForTimeout(600);
await press(p.getByRole("button", { name: "Choose from the library" }), "Enter");
const rows = p.locator("[role=option][data-doc]");
const n = await rows.count();
check(`library lists ${n} documents of the expected type`, n > 0);
const all = p.locator("[role=option]:not([data-doc])");
check("a Select all row is shown", (await all.textContent()).includes(`Select all ${n}`));
await press(all, "Space"); check(`Select all selects all ${n}`, (await count()) === n);
await p.screenshot({ path: "data/screens/picker-all.png" });
await press(all, "Space"); check("Select all again clears", (await count()) === 0);
await p.getByPlaceholder("Filter documents").fill("wakix"); await p.waitForTimeout(250);
const m = await rows.count();
check(`filter narrows to ${m}`, m > 0 && m < n);
check("the row says how many match", (await all.textContent()).includes(`Select all ${m} matching "wakix"`));
await press(all, "Space"); check(`selects only the ${m} matching`, (await count()) === m);
await press(rows.first(), "Space"); check("unticking one leaves the rest", (await count()) === m - 1);
await p.screenshot({ path: "data/screens/picker-filtered.png" });
if (errs.length) { ok = false; console.log("page errors:", errs); }
await b.close(); process.exit(ok ? 0 : 1);
