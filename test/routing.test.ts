// Which model answers first: the original tiered rule, the risk rule, stakes, and the cost counterfactual.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chunk, Question } from "../schema/types.ts";
import type { Index } from "../src/db.ts";
import { routeFor } from "../src/engine/cell.ts";
import { runCost } from "../src/summary.ts";
import { wilson } from "../src/eval/stats.ts";

const chunk = (docId: string, page: number, text = "Clean text."): Chunk =>
  ({ id: `${docId}#${page}`, docId, docVersion: "1.0", page, charStart: 0, charEnd: text.length, text });
const fake = (ocrPages: Record<string, number[]> = {}) =>
  ({ pages: (docId: string) => (ocrPages[docId] ?? []).map((page) => ({ page, textSource: "ocr" })) }) as unknown as Index;
const plain: Question = { id: "g", name: "G", ask: "?", answer: "text" };
const cmpQ: Question = { id: "v", name: "V", ask: "?", answer: "choice", choices: ["a", "b"],
  compareTo: { from: "related", docType: "spec", sameProduct: true } };
const rt = (chunks: Chunk[]) => ({ chunks, docs: [], searchedScope: "" }) as never;
const cmp = (chunks: Chunk[], nDocs = 1) => ({ res: { status: "resolved", rung: 3, docs: Array(nDocs).fill({}), text: "" }, compared: rt(chunks) }) as never;

test("tiered (original rule): comparisons on the frontier model, everything else small", () => {
  assert.equal(routeFor(fake(), plain, "tiered").tier, "small");
  assert.equal(routeFor(fake(), cmpQ, "tiered").tier, "frontier");
});

test("risk: a clean comparison goes small; scanned, redacted or several documents go to the frontier model", () => {
  const row = rt([chunk("ROW", 1)]);
  assert.deepEqual(routeFor(fake(), cmpQ, "risk", row, cmp([chunk("SPEC", 2)])), { tier: "small", reason: "a comparison of clean, fully readable text" });
  assert.match(routeFor(fake({ SPEC: [2] }), cmpQ, "risk", row, cmp([chunk("SPEC", 2)])).reason, /scanned/);
  assert.equal(routeFor(fake({ SPEC: [9] }), cmpQ, "risk", row, cmp([chunk("SPEC", 2)])).tier, "small"); // OCR elsewhere in the doc
  assert.match(routeFor(fake(), cmpQ, "risk", row, cmp([chunk("SPEC", 2, "contains (b) (4) mg mannitol")])).reason, /redactions/);
  assert.match(routeFor(fake(), cmpQ, "risk", row, cmp([chunk("SPEC", 2)], 2)).reason, /several documents/);
  assert.equal(routeFor(fake(), plain, "risk", row).tier, "small");
});

test("stakes: a high-stakes question always goes to the frontier model, except in the all-small eval arm", () => {
  const hi = { ...plain, stakes: "high" as const };
  assert.equal(routeFor(fake(), hi, "risk").tier, "frontier");
  assert.equal(routeFor(fake(), hi, "tiered").tier, "frontier");
  assert.equal(routeFor(fake(), hi, "all-small").tier, "small");
  assert.equal(routeFor(fake(), plain, "all-frontier").tier, "frontier");
});

test("run cost: fast-model attempts repriced at the frontier price for the counterfactual", () => {
  const c = runCost({ attempts: { a: [{ tier: "small", costUSD: 0.01 } as never], b: [{ tier: "frontier", costUSD: 0.5 } as never] } });
  assert.equal(c.actual.toFixed(2), "0.51");
  assert.equal(c.allFrontier.toFixed(2), "0.90"); // 0.01 x 40 + 0.5
});

test("Wilson interval stays inside 0 to 100% at the extremes", () => {
  const [lo, hi] = wilson(14, 14);
  assert.ok(lo > 0.75 && hi === 1);
  assert.deepEqual(wilson(0, 0), [0, 1]);
});
