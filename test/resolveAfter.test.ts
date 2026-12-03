// compareTo "related" with alsoDocTypes + filedAfter: "what came after this letter".
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DocumentMeta } from "../schema/types.ts";
import { validateReview } from "../src/config.ts";
import { Index } from "../src/db.ts";
import { runCell } from "../src/engine/cell.ts";
import type { ModelClient, ModelRequest } from "../src/model/types.ts";
import type { Question } from "../schema/types.ts";
import { resolveRelated } from "../src/resolve.ts";

const doc = (docId: string, docType: string, submissionDate: string | null, productCode = "VOQ"): DocumentMeta =>
  ({ docId, docVersion: "1.0", docType, submissionDate, productCode, market: "United States", parseStatus: "ok",
     applicationNumber: "NDA 215151", sequence: null, leafId: null } as unknown as DocumentMeta);
const fake = (docs: DocumentMeta[]) => ({ docs: (f: { docType?: string }) => docs.filter((d) => !f.docType || d.docType === f.docType) }) as unknown as Index;
const sel = { from: "related" as const, docType: "submission", alsoDocTypes: ["approval-letter"], sameProduct: true as const, filedAfter: true as const };
const letter = doc("CRL", "ha-letter", "2023-02-07");

test("pool includes the extra document type; the most recent one after the letter is used", () => {
  const r = resolveRelated(fake([doc("SUB1", "submission", "2023-05-01"), doc("AP", "approval-letter", "2023-11-01"), letter]), sel, letter);
  assert.equal(r.status, "resolved");
  assert.deepEqual(r.docs.map((d) => d.docId), ["AP"]);
  assert.match(r.text, /approval letter for this product in the United States dated after 7 Feb 2023 \(1 Nov 2023\)/);
  assert.match(r.text, /1 earlier one \(SUB1 v1.0\) was not used/);
});

test("a document dated before (or on) the letter is excluded, as is another product", () => {
  const r = resolveRelated(fake([doc("OLD", "approval-letter", "2020-01-01"), doc("SAME", "submission", "2023-02-07"),
    doc("OTHER", "approval-letter", "2024-01-01", "XYZ"), letter]), sel, letter);
  assert.equal(r.status, "missing");
  assert.equal(r.text, "No submission or approval letter for this product in the United States dated after 7 Feb 2023 is in the library.");
});

test("a letter with no date cannot be placed in time", () => {
  const r = resolveRelated(fake([doc("AP", "approval-letter", "2023-11-01")]), sel, doc("CRL", "ha-letter", null));
  assert.equal(r.status, "missing");
  assert.match(r.text, /no date/);
});

test("validation of the new fields", () => {
  const q = (compareTo: object) => ({ id: "r", name: "r", documents: { from: "upload", docIds: [] },
    questions: [{ id: "m", name: "M", ask: "?", answer: "choice", choices: ["a", "b"], compareTo }] });
  assert.deepEqual(validateReview(q(sel) as never), []);
  assert.ok(validateReview(q({ ...sel, alsoDocTypes: "approval-letter" }) as never).some((e) => /alsoDocTypes/.test(e)));
  assert.ok(validateReview(q({ ...sel, filedAfter: false }) as never).some((e) => /filedAfter/.test(e)));
  assert.ok(validateReview(q({ ...sel, latestApproved: true }) as never).some((e) => /cannot be combined/.test(e)));
});

// compareOptional: a later document may update a date; when it says nothing, the letter's own date stands.
const realIndex = new Index();
const letterDoc = realIndex.doc("HA-L06")!;
const script = (pick: (req: ModelRequest) => { side: "row" | "compared"; value: string; absent: boolean }) => ({
  name: "script",
  async answer(req: ModelRequest) {
    const p = pick(req);
    const cite = (s: string) => { const c = req.chunks.find((x) => x.side === s)!; return { chunkId: c.id, quote: c.text.slice(0, 40) }; };
    const citations = p.side === "row" ? [cite("row")] : [cite("row"), cite("compared")];
    return { answer: { found: true, value: p.value, citations, compareSideAbsent: p.absent, note: "n", pendingValue: null }, tokensUsed: 1, model: "script" };
  },
  async proposeMetadata() { throw new Error("not used"); },
}) as unknown as ModelClient;
const dueQ = (optional: boolean): Question => ({ id: "due", name: "Due date", ask: "By when?", answer: "date",
  compareTo: { from: "related", docType: "submission", alsoDocTypes: ["approval-letter"], sameProduct: true, filedAfter: true },
  ...(optional ? { compareOptional: true as const } : {}) });

test("compareOptional: compared side silent, the row's own date stands with one citation", async () => {
  const m = script(() => ({ side: "row", value: "2024-01-31", absent: true }));
  const { cell } = await runCell({ index: realIndex, model: m, question: dueQ(true), unit: { unitId: "HA-L06", docs: [letterDoc] }, runId: "t", rowId: "r" });
  assert.equal(cell.status, "ok");
  assert.deepEqual(cell.value, { date: "2024-01-31" });
  assert.equal(cell.citations.length, 1);
  const without = await runCell({ index: realIndex, model: m, question: dueQ(false), unit: { unitId: "HA-L06", docs: [letterDoc] }, runId: "t", rowId: "r" });
  assert.equal(without.cell.status, "not_found"); // the old behaviour, unchanged for other comparisons
});

test("compareOptional: a later document that updates the date must be cited", async () => {
  const m = script(() => ({ side: "compared", value: "2025-04-30", absent: false }));
  const { cell } = await runCell({ index: realIndex, model: m, question: dueQ(true), unit: { unitId: "HA-L06", docs: [letterDoc] }, runId: "t", rowId: "r" });
  assert.equal(cell.status, "ok");
  assert.deepEqual(cell.value, { date: "2025-04-30" });
  assert.equal(cell.citations.length, 2);
});

test("compareOptional validation", () => {
  const r = (q: object) => ({ id: "r", name: "r", documents: { from: "upload", docIds: [] }, questions: [q] });
  assert.deepEqual(validateReview(r(dueQ(true)) as never), []);
  assert.ok(validateReview(r({ ...dueQ(true), compareTo: undefined }) as never).some((e) => /only applies to a comparison/.test(e)));
  assert.ok(validateReview(r({ ...dueQ(true), answer: "choice", choices: ["a", "b"] }) as never).some((e) => /non-choice/.test(e)));
});
