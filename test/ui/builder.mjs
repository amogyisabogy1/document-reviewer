// Build a template in the browser: pick what people add, write the questions, and check that everything
// else (document types, required details, grouping) is worked out and saved. Removes the template afterwards.
import { webkit } from "playwright";
import { existsSync, readFileSync, rmSync } from "node:fs";
const B = "http://127.0.0.1:5180/";
const br = await webkit.launch(); const p = await br.newPage({ viewport: { width: 1440, height: 1000 } });
const errs = []; p.on("pageerror", (e) => errs.push(e.message));
let ok = true; const check = (n, c) => { ok &&= !!c; console.log(`${c ? "✓" : "✗"} ${n}`); };
await p.goto(B + "#/templates/new", { waitUntil: "networkidle" }); await p.waitForTimeout(500);

const body = await p.locator("body").innerText();
check("no document-type checklist and no model toggle", !/Documents people add when they run it|larger model/i.test(body));
await p.locator("#tb-name").fill("ZZ Builder test, labelling commitments");
await p.locator("textarea").first().fill("Test template made by the browser test.");
await p.locator("#tb-main").selectOption("ha-letter");
check("what people add is one sentence", /People add their health authority letters, and each one becomes a row\./.test(await p.getByTestId("tb-brings").innerText()));

const answer = (i) => p.locator("select:has(option[value='choice'])").nth(i);
await p.getByPlaceholder("e.g. Shelf life").first().fill("Requests");
await answer(0).selectOption("list");
await p.getByPlaceholder("e.g. What shelf life").first().fill("List every request in this letter.");
await p.getByRole("button", { name: "Add question" }).click();
check("one question open at a time", (await p.getByPlaceholder("e.g. Shelf life").count()) === 1 && (await p.getByPlaceholder("e.g. Shelf life").inputValue()) === "");
await p.getByPlaceholder("e.g. Shelf life").fill("Risk");
await answer(0).selectOption("choice");
await p.getByPlaceholder("e.g. What shelf life").fill("How risky is this request?");
await p.locator("select").filter({ hasText: "Yes / no / cannot determine" }).selectOption({ label: "Low / medium / high risk" });
await p.getByText("Check the answer against another document").click();
check("comparison reads as a sentence with real inputs", /Compare with.*for the same product in/s.test(await p.getByTestId("tb-compare").innerText()));
check("required details follow from the comparison", /product and market/.test(await p.getByTestId("tb-requires").innerText()));
await p.getByText("Check the answer against another document").click(); // back off: risk is not a comparison
await p.getByText('One row for each item in "Requests"', { exact: false }).click();
check("preview reflects the split", /a row for every item in "Requests"/.test(await p.getByTestId("tb-preview").innerText()));
const rows = await p.getByTestId("tb-question").allInnerTexts();
check("questions collapse to scannable lines", rows.length === 2 && /Requests/.test(rows[0]) && /one row per item/.test(rows[0]));

await p.getByRole("button", { name: "Save template" }).click(); await p.waitForTimeout(800);
check("save returns to the template list", p.url().endsWith("#/templates"));
const f = "templates/zz-builder-test-labelling-commitments.json";
check("template saved", existsSync(f));
if (existsSync(f)) {
  const t = JSON.parse(readFileSync(f, "utf8"));
  check("ids derived from names", t.questions.map((q) => q.id).join(",") === "requests,risk");
  check("rows split by the list question", t.splitBy === "requests");
  check("document types and details worked out", JSON.stringify(t.inputs) === JSON.stringify({ accepts: ["ha-letter"], requires: [] }));
  check("option preset stored", JSON.stringify(t.questions[1].choices) === JSON.stringify(["low", "medium", "high"]));
  rmSync(f);
}
await p.goto(B + "#/templates/new", { waitUntil: "networkidle" }); await p.waitForTimeout(400);
await p.locator("select").first().selectOption({ label: 'Copy of "Stability protocols: storage condition, timepoints, acceptance criteria, deviations, bracketing justification, post-approval commitment"' }); await p.waitForTimeout(700);
check("start from a copy pre-fills it", (await p.locator("#tb-name").inputValue()) === "Stability protocols: storage condition, timepoints, acceptance criteria, deviations, bracketing justification, post-approval commitment (copy)");
// The app's stability template reads one quality assessment report per row (no related documents).
check("rows are one document each for this template", await p.locator('input[type=radio][value="each"]').isChecked());
check("six questions, all collapsed", (await p.getByTestId("tb-question").count()) === 6 && (await p.getByPlaceholder("e.g. Shelf life").count()) === 0);
await p.screenshot({ path: "data/screens/template-builder-copy.png", fullPage: true });
check("no page errors", errs.length === 0);
await br.close(); process.exit(ok ? 0 : 1);
