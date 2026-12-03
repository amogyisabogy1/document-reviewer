import { test } from "node:test";
import assert from "node:assert/strict";
import { letterIn, mainStorage, mentionsStorage, monthsIn, sameExcipient, scoreReal, studyFitsLabel, type Key } from "../src/eval/real.ts";
import type { RunResult } from "../src/engine/run.ts";

test("excipient names match across EU, US and review wording", () => {
  const same: [string, string][] = [
    ["Cellulose, microcrystalline (E 460)", "MICROCRYSTALLINE CELLULOSE"],
    ["Disodium Edetate, USP/Ph Eur", "Edetate Sodium"],
    ["HCl, USP/NF/Ph Eur", "Hydrochloric Acid"],
    ["NaOH, USP/NF/Ph Eur", "Sodium Hydroxide"],
    ["WFI, USP/Ph Eur", "Water"],
    ["Dodecyl maltoside (DDM), in house", "N-DODECYL .BETA.-D-MALTOSIDE"],
    ["sodium starch glycollate", "Sodium starch glycolate"],
    ["Poly(vinyl alcohol)", "Polyvinyl alcohol"],
    ["Macrogol 3350", "Polyethylene Glycol 8000"],
    ["Sodium laurilsulfate (E 487)", "sodium lauryl sulfate"],
    ["Silica, colloidal anhydrous", "Colloidal silicon dioxide"],
    ["ferrosoferric oxide (E172)", "Iron oxide black"],
    ["Citric acid Anhydrous, USP", "ANHYDROUS CITRIC ACID"],
  ];
  for (const [a, b] of same) assert.ok(sameExcipient(a, b), `${a} = ${b}`);
  const different: [string, string][] = [
    ["Sodium chloride", "Sodium hydroxide"], ["Sodium", "Sodium chloride"], ["Opadry II", "Titanium dioxide"],
    ["Lactose monohydrate", "Mannitol"], ["Povidone K90", "Crospovidone"],
  ];
  for (const [a, b] of different) assert.ok(!sameExcipient(a, b), `${a} != ${b}`);
});

test("shelf life and storage are read from answer text", () => {
  assert.deepEqual(monthsIn("Proposed expiry of 18 months when stored at 20 to 25°C"), [18]);
  assert.deepEqual(monthsIn("A shelf life of 3 years is acceptable"), [36]);
  assert.equal(mainStorage([8, 30]), 8);
  assert.equal(mainStorage([15, 25, 30]), 25);
  assert.equal(mainStorage([0]), 0);
  assert.ok(mentionsStorage("Store in a refrigerator (2°C - 8°C)", 8));
  assert.ok(mentionsStorage("Store at 20°C to 25°C", 25));
  assert.ok(!mentionsStorage("Store at 20°C to 25°C", 8));
  assert.ok(!mentionsStorage("Proposed shelf-life of 24 months; store above 25°C", 25));
  assert.ok(mentionsStorage("Do not store above 25°C", 25));
  assert.ok(mentionsStorage("This medicinal product does not require any special storage conditions", 0));
});

test("a letter counts as held only when its date line is in the file", () => {
  assert.ok(letterIn("dear ms. smith: ... june 29, 2026 ...", "2026-06-29"));
  assert.ok(letterIn("letter dated 03/10/2020", "2020-03-10"));
  assert.ok(!letterIn("june 29, 2026", "2025-06-29"));
});

test("Met? is judged against a later approval only when that approval letter is in the library", () => {
  const key: Key = { products: {}, letters: { "123456": { approvedLater: true, addressees: ["Jane Roe"], letters: [{ date: "2024-01-01", addressee: "Jane Roe" }], pmr: [], arca: null } } };
  const run = {
    rows: [{ rowId: "L::item", unitId: "L", key: "item" }],
    cells: { "L::item": { met: { value: { choice: "cannot determine" }, status: "ok" }, owner: { value: { text: "Jane Roe, Director" }, status: "ok" } } },
  } as unknown as RunResult;
  const doc = () => ({ docId: "L", applicationNumber: "NDA 123456", submissionDate: "2024-01-01" }) as never;
  const without = scoreReal("letters", run, key, doc, () => "dear jane roe", () => false);
  assert.equal(without.parts["Met? when there is no later approval letter"].k, 1);
  const withLetter = scoreReal("letters", run, key, doc, () => "dear jane roe", () => true);
  assert.equal(withLetter.parts["Met? when a later approval letter is in the library"].k, 0);
  assert.equal(withLetter.parts["owner names the letter's addressee"].k, 1);
});

test("owner keys: a trailing full stop still matches, and a redacted addressee is not scored", () => {
  const run = (owner: string) => ({
    rows: [{ rowId: "L::item", unitId: "L", key: "item" }],
    cells: { "L::item": { met: { value: { choice: "cannot determine" }, status: "ok" }, owner: { value: { text: owner }, status: "ok" } } },
  }) as unknown as RunResult;
  const doc = () => ({ docId: "L", applicationNumber: "BLA 123456", submissionDate: "2024-01-01" }) as never;
  const key = (addressee: string): Key => ({ products: {}, letters: { "123456": { approvedLater: false, addressees: [addressee], letters: [{ date: "2024-01-01", addressee }], pmr: [], arca: null } } });
  const dotted = scoreReal("letters", run("Ana M. Vaz, Associate VP"), key("Ana M. Vaz."), doc, () => "dear ana m. vaz:", () => false);
  assert.equal(dotted.parts["owner names the letter's addressee"].k, 1);
  const redacted = scoreReal("letters", run(""), key("(b) (6)"), doc, () => "dear (b) (6):", () => false);
  assert.equal(redacted.parts["owner names the letter's addressee"].n, 0);
});

test("stability study conditions fit the label's storage", () => {
  assert.ok(studyFitsLabel("Long-term 5°C ± 3°C; accelerated 25°C/60% RH", 8));
  assert.ok(!studyFitsLabel("Long-term 25°C/60% RH; accelerated 40°C/75% RH", 8));
  assert.ok(studyFitsLabel("Long-term 25°C/60% RH; accelerated 40°C/75% RH", 25));
  assert.ok(studyFitsLabel("30 °C/75% RH for 36 months", 0));
  assert.ok(!studyFitsLabel("Long-term storage condition; accelerated storage condition", 25));
});
