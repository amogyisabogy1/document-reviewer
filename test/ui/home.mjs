// Home page: each task card opens the upload workflow (click anywhere, Start button, keyboard, or drop files).
import { webkit } from "playwright";
const B = "http://127.0.0.1:5180/";
const br = await webkit.launch(); const p = await br.newPage({ viewport: { width: 1440, height: 900 } });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
let ok = true; const check = (n, c) => { ok &&= c; console.log(`${c ? "✓" : "✗"} ${n}`); };
const home = async () => { await p.goto(B + "#/", { waitUntil: "networkidle" }); await p.waitForTimeout(400); };
const card = (name) => p.getByRole("button", { name: `Start ${name}`, exact: true });

await home(); await card("Health authority letters: commitment, due date, met, owner").locator("p").first().click(); await p.waitForTimeout(300);
check("clicking a card's text opens its workflow", p.url().endsWith("#/launch/ha-commitments"));
await home(); await card("Stability protocols: storage condition, timepoints, acceptance criteria, deviations, bracketing justification, post-approval commitment").getByRole("button", { name: "Start" }).click(); await p.waitForTimeout(300);
check("the Start button opens its workflow", p.url().endsWith("#/launch/stability-eu-epar-test"));
await home(); await card("CMC sections: excipient grade, justification, guidance cited, contradicts current spec?").focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(300);
check("Enter on a focused card opens its workflow", p.url().endsWith("#/launch/cmc-excipients-eu-epar-test"));
await home();
const dt = await p.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(["%PDF-1.4 test"], "dropped-letter.pdf", { type: "application/pdf" })); return d; });
await card("Health authority letters: commitment, due date, met, owner").dispatchEvent("drop", { dataTransfer: dt }); await p.waitForTimeout(600);
check("dropping a PDF on a card opens the workflow with the file listed",
  p.url().endsWith("#/launch/ha-commitments") && await p.getByText("dropped-letter.pdf").isVisible());
await home();
check("the page separates ready-made from your own", await p.getByText("Ready-made", { exact: true }).isVisible() && await p.getByText("Your own", { exact: true }).isVisible());
await p.getByRole("button", { name: "Create your own review type" }).click(); await p.waitForTimeout(300);
check("the Create your own tile opens the template builder", p.url().endsWith("#/templates/new"));
check("no page errors", errs.length === 0);
await br.close(); process.exit(ok ? 0 : 1);
