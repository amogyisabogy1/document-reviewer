import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Index } from "../src/db.ts";
import { FUZZY_THRESHOLD, normalize, sequenceRatio, verifyQuote } from "../src/verify.ts";

const index = new Index();
const MGS_CHUNK = "TLV-US-P4-0001@1.0#p2.c3";
const chunk = index.chunk(MGS_CHUNK)!;
const docText = (index.db.prepare("SELECT text FROM doc_text WHERE docId = ?").get("TLV-US-P4-0001") as { text: string }).text;

test("threshold is 0.95", () => assert.equal(FUZZY_THRESHOLD, 0.95));

test("TS port matches Python difflib.SequenceMatcher(autojunk=False).ratio()", () => {
  const fx = JSON.parse(readFileSync("test/fixtures/difflib.json", "utf8")) as { a: string; b: string; ratio: number }[];
  for (const f of fx) assert.ok(Math.abs(sequenceRatio(f.a, f.b) - f.ratio) < 1e-12, `${f.a} | ${f.b}`);
});

test("normalize collapses whitespace, lowercases, maps back to original offsets", () => {
  const n = normalize("  The  GRADE\n is ");
  assert.equal(n.s, "the grade is");
  assert.equal(n.map[4], 7); // 'g' of GRADE: two leading spaces + "The" + two spaces
});

test("exact quote verifies and locates the span in document offsets", () => {
  const q = "The grade specified for magnesium stearate is NF / Ph. Eur.";
  const v = verifyQuote(chunk, q);
  assert.equal(v.method, "exact");
  assert.equal(docText.slice(v.charStart, v.charEnd), q);
});

test("quote with different line breaks and case still verifies exactly", () => {
  const q = "nickel and cadmium are addressed in the elemental impurities risk assessment.";
  const v = verifyQuote(chunk, q);
  assert.equal(v.method, "exact");
  assert.equal(docText.slice(v.charStart, v.charEnd).replace(/\s+/g, " ").toLowerCase(), q);
});

test("one-character slip in a long quote passes the fuzzy fallback", () => {
  const v = verifyQuote(chunk, "Used at 0.75% w/w; final blending time is fixed at 3 minutes to avoid overlubrication.");
  assert.equal(v.method, "fuzzy");
  assert.ok(v.ratio >= 0.95 && v.ratio < 1);
  assert.match(docText.slice(v.charStart, v.charEnd), /^Used at 0\.75% w\/w; final blending/);
});

test("a paraphrase does not verify", () => {
  const v = verifyQuote(chunk, "Magnesium stearate is used at 0.75% and blended for three minutes.");
  assert.equal(v.verified, false);
  assert.ok(v.ratio < 0.95);
});

test("a fabricated sentence does not verify", () => {
  assert.equal(verifyQuote(chunk, "Magnesium stearate of vegetable origin is required.").verified, false);
});

test("the right words in the wrong chunk do not verify: the chunk ID matters", () => {
  // "NF / Ph. Eur." is in five chunks of this document; this sentence is only in p2.c3.
  const other = index.chunk("TLV-US-P4-0001@1.0#p1.c3")!;
  assert.ok(other.text.includes("NF / Ph. Eur."));
  assert.equal(verifyQuote(other, "The grade specified for magnesium stearate is NF / Ph. Eur.").verified, false);
});

test("a chunk ID that does not exist does not verify", () => {
  assert.equal(verifyQuote(undefined, "anything").verified, false);
});

test("OCR text verifies against what OCR produced, misread included", () => {
  const c = index.chunks("HA-L12", "1.0").find((x) => x.text.includes("Certiflcate"))!;
  assert.equal(verifyQuote(c, "Provide the Certiflcate of Suitability (CEP)").method, "exact");
  // The human-visible spelling differs by one letter: accepted only through the 0.95 fuzzy rule.
  assert.equal(verifyQuote(c, "Provide the Certificate of Suitability (CEP) or equivalent TSE/BSE documentation").method, "fuzzy");
});
