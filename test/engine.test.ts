import assert from "node:assert/strict";
import { test } from "node:test";
import type { Question, Review } from "../schema/types.ts";
import { loadReviews } from "../src/catalog.ts";
import { validateReview } from "../src/config.ts";
import { Index } from "../src/db.ts";
import { runCell, typeErrors } from "../src/engine/cell.ts";
import { runReview } from "../src/engine/run.ts";
import { MockModel, type Faults } from "../src/model/mock.ts";

const index = new Index();
const cmc = loadReviews().find((r) => r.id === "cmc-excipient-grade")!;
const grade = cmc.questions.find((q) => q.id === "grade")!;
const unit = { unitId: "TLV-US-P4-0001", docs: [index.doc("TLV-US-P4-0001")!] };
const row = { key: "Magnesium stearate", column: "Excipient" };

const cell = (faults: Faults = {}, q: Question = grade, r: typeof row | undefined = row) =>
  runCell({ index, model: new MockModel(faults), question: q, unit, row: r, runId: "t", rowId: "r" });

test("happy path: ok, small tier, one verified citation pinned to version, page and offsets", async () => {
  const { cell: c, job } = await cell();
  assert.equal(c.status, "ok");
  assert.equal(c.tier, "small");
  assert.deepEqual(c.value, { text: "The grade specified for magnesium stearate is NF / Ph. Eur." });
  assert.equal(c.citations.length, 1);
  const [ci] = c.citations;
  assert.equal(ci.verified, true);
  assert.equal(ci.chunkId, "TLV-US-P4-0001@1.0#p2.c3");
  assert.equal(ci.docVersion, "1.0");
  assert.equal(ci.page, 2);
  assert.equal(job.attempts, 1);
  assert.equal(job.status, "done");
});

test("cell value is never a bare string", async () => {
  const { cell: c } = await cell();
  assert.equal(typeof c.value, "object");
});

test("fabricated quote on small -> one escalation -> frontier answer is used", async () => {
  const { cell: c, job, attempts } = await cell({ grade: { small: "fabricate" } });
  assert.equal(c.status, "ok");
  assert.equal(c.tier, "frontier");
  assert.equal(job.attempts, 2);
  assert.equal(attempts[0].outcome, "invalid");
  assert.ok(c.tokensUsed > attempts[1].tokensUsed); // both attempts are counted
});

test("fabricated on both tiers -> unverified, no value, no citations, escalation capped at one", async () => {
  const { cell: c, job } = await cell({ grade: { small: "fabricate", frontier: "fabricate" } });
  assert.equal(c.status, "unverified");
  assert.equal(c.value, null);
  assert.deepEqual(c.citations, []);
  assert.equal(job.attempts, 2);
  assert.equal(job.failureKind, "verification");
});

test("right quote, wrong chunk ID -> unverified", async () => {
  const { cell: c, attempts } = await cell({ grade: { small: "wrong-chunk", frontier: "wrong-chunk" } });
  assert.equal(c.status, "unverified");
  assert.match(attempts[0].reasons.join(" "), /not found in chunk/);
});

test("answer with no citation is not an answer", async () => {
  const { cell: c } = await cell({ grade: { small: "no-citation", frontier: "no-citation" } });
  assert.equal(c.status, "unverified");
  assert.equal(c.value, null);
});

test("value of the wrong type -> invalid -> escalates", async () => {
  const { cell: c, job, attempts } = await cell({ grade: { small: "bad-type" } });
  assert.equal(attempts[0].outcome, "invalid");
  assert.equal(c.status, "ok");
  assert.equal(job.attempts, 2);
});

test("small-tier not_found is final by default: no frontier re-check, searchedScope says what was read", async () => {
  const { cell: c, job } = await cell({ grade: { small: "not-found", frontier: "not-found" } });
  assert.equal(c.status, "not_found");
  assert.equal(c.tier, "small");
  assert.equal(job.attempts, 1);
  assert.match(c.searchedScope!, /TLV-US-P4-0001 v1\.0 \(all 2 pages\)/);
});

test("recheckNotFound opts a question into a frontier re-check of a small-tier not_found", async () => {
  const q = { ...grade, recheckNotFound: true };
  const { cell: c, job } = await cell({ grade: { small: "not-found" } }, q);
  assert.equal(job.attempts, 2);
  assert.equal(c.status, "ok");
  assert.equal(c.tier, "frontier");
});

test("an answer that only says the information is absent is a not_found, not a value", async () => {
  const { saysAbsent } = await import("../src/engine/cell.ts");
  const text = { ...grade };
  const table = { ...grade, answer: "table" as const };
  for (const v of ["The chunks state no formal post-approval stability commitment.", "Not specified", "None reported: all results within specification",
    "No item-specific corrective action is stated in the letter."]) assert.equal(saysAbsent(text, v), true, v);
  for (const v of ["NF / Ph. Eur.; vegetable origin only", "Notably, the grade is NF", "Nonclinical grade not applicable to coating",
    "No grade-specific reason is given. The grade is stated as NF / Ph. Eur., and the excipient is used at 0.75% w/w as a lubricant.",
    "No selection rationale is stated for talc beyond asbestos control: the grade is USP with absence of asbestos confirmed per lot."])
    assert.equal(saysAbsent(text, v), false, v);
  assert.equal(saysAbsent(table, { columns: ["c", "v"], rows: [["Long-term", "Not specified in the chunks"], ["Accelerated", "Not specified in the chunks"]] }), true);
  assert.equal(saysAbsent(table, { columns: ["c", "v"], rows: [["Long-term", "25 °C / 60% RH"], ["Accelerated", "Not specified"]] }), false);
});

test("API error on both tiers -> job failed, cell unverified (never blank)", async () => {
  const { cell: c, job } = await cell({ grade: { small: "error", frontier: "error" } });
  assert.equal(job.status, "failed");
  assert.equal(job.failureKind, "model");
  assert.equal(c.status, "unverified");
});

test("absent item: honest not_found with scope, after one frontier look", async () => {
  const { cell: c } = await cell({}, grade, { key: "Titanium dioxide", column: "Excipient" });
  assert.equal(c.status, "not_found");
  assert.ok(c.searchedScope);
});

test("reads filter with no matching doc types searches nothing and says so", async () => {
  const q: Question = { ...grade, id: "x", reads: ["protocol"] };
  const { cell: c, job } = await cell({}, q);
  assert.equal(c.status, "not_found");
  assert.equal(job.failureKind, "retrieval");
  assert.match(c.searchedScope!, /nothing was searched/);
});

test("choice outside choices is rejected by validation", () => {
  const q: Question = { id: "c", name: "c", ask: "c", answer: "choice", choices: ["met", "not met"] };
  assert.deepEqual(typeErrors(q, "met"), []);
  assert.equal(typeErrors(q, "probably").length, 1);
});

test("date validation rejects impossible dates", () => {
  const q: Question = { id: "d", name: "d", ask: "d", answer: "date" };
  assert.deepEqual(typeErrors(q, "2026-03-01"), []);
  assert.equal(typeErrors(q, "2026-02-30").length, 1);
  assert.equal(typeErrors(q, "March 1, 2026").length, 1);
  assert.deepEqual(typeErrors(q, "2026-10"), [], "a month-only deadline is allowed");
  assert.equal(typeErrors(q, "2026-13").length, 1);
});

test("cache key depends on row and document content, not just version label", async () => {
  const a = await cell();
  const b = await cell({}, grade, { key: "Talc", column: "Excipient" });
  assert.notEqual(a.job.cacheKey, b.job.cacheKey);
});

test("splitBy builds one row per listed item; a unit with no verified list stays visible as blocked", async () => {
  const run = await runReview({ review: cmc, index, model: new MockModel(), questionIds: ["grade"],
    unitFilter: (u) => u.unitId === "TLV-US-P4-0001" });
  assert.deepEqual(run.rows.map((r) => r.key), ["Colloidal silicon dioxide", "Croscarmellose sodium",
    "Lactose monohydrate", "Magnesium stearate", "Microcrystalline cellulose", "Sodium lauryl sulfate"]);
  const blocked = await runReview({ review: cmc, index, model: new MockModel({ excipients: { small: "fabricate", frontier: "fabricate" } }),
    questionIds: ["grade"], unitFilter: (u) => u.unitId === "TLV-US-P4-0001" });
  assert.equal(blocked.rows.length, 1);
  assert.match(blocked.rows[0].blocked!, /unverified/);
});

test("splitBy: an item listed twice (any case) becomes one row, so row IDs and cells never collide", async () => {
  const base = new MockModel();
  const model = Object.assign(Object.create(base), {
    async answer(req: Parameters<MockModel["answer"]>[0]) {
      const r = await base.answer(req);
      if (req.question.id === "excipients" && Array.isArray(r.answer?.value)) {
        const items = r.answer.value as string[];
        r.answer.value = [...items, items[0].toUpperCase(), ` ${items[1]} `];
      }
      return r;
    },
  }) as MockModel;
  const run = await runReview({ review: cmc, index, model, questionIds: ["grade"], unitFilter: (u) => u.unitId === "TLV-US-P4-0001" });
  const ids = run.rows.map((r) => r.rowId);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, ids.length);
});

test("a perDocument question is asked once per document, not on every row, and its past date counts once", async () => {
  const docQ: Question = { id: "filed", name: "Filing date", ask: "What is the date of this document?", answer: "date", perDocument: true };
  const r: Review = { ...cmc, id: "per-doc", questions: [...cmc.questions, docQ] };
  assert.deepEqual(validateReview(r), []);
  const model = new MockModel();
  const run = await runReview({ review: r, index, model, questionIds: ["grade", "filed"], unitFilter: (u) => u.unitId === "TLV-US-P4-0001" });
  assert.equal(run.rows.length, 6);
  assert.ok(run.cells["TLV-US-P4-0001"]?.filed, "answered under the document");
  assert.equal(run.rows.filter((row) => run.cells[row.rowId]?.filed).length, 0, "not repeated on rows");
  assert.equal(run.jobs.filter((j) => j.questionId === "filed").length, 1);
  const { summarize } = await import("../src/summary.ts");
  const cell = run.cells["TLV-US-P4-0001"].filed;
  if (cell.status === "ok") {
    const s = summarize(r, { ...run, cells: { ...run.cells, "TLV-US-P4-0001": { filed: { ...cell, value: { date: "2000-01-01" } } } } }, "2026-12-02");
    assert.equal(s.docOverdue, 1);
    assert.equal(s.overdue, 0, "a document-level date never counts as an overdue row");
  }
  assert.ok(validateReview({ ...r, questions: r.questions.map((q) => q.id === r.splitBy ? { ...q, perDocument: true as const } : q) })
    .some((x) => /already asked once per document/.test(x)));
});

test("a fourth review is just data: a new config validates and runs with no code change", async () => {
  const r: Review = { id: "ad-hoc", name: "Ad hoc", documents: { from: "upload", docIds: ["SUB-TLV-0007"] },
    questions: [{ id: "f2", name: "f2", ask: "What f2 similarity factor values were reported?", answer: "text" }] };
  assert.deepEqual(validateReview(r), []);
  const run = await runReview({ review: r, index, model: new MockModel() });
  assert.equal(run.cells["SUB-TLV-0007"].f2.status, "ok");
});

test("config validation catches what the engine cannot run", () => {
  const bad = { ...cmc, splitBy: "grade", questions: [...cmc.questions,
    { id: "v", name: "v", ask: "v", answer: "choice" } as Question] };
  const e = validateReview(bad);
  assert.ok(e.some((x) => /must have answer "list"/.test(x)));
  assert.ok(e.some((x) => /requires at least two choices/.test(x)));
});

// ───────────── comparisons (step 3) ─────────────
const vsSpec = cmc.questions.find((q) => q.id === "vsSpec")!;
const unitOf = (id: string) => ({ unitId: id, docs: [index.doc(id)!] });
const cmpCell = (docId: string, key: string, faults: Faults = {}) =>
  runCell({ index, model: new MockModel(faults), question: vsSpec, unit: unitOf(docId), row: { key, column: "Excipient" }, runId: "t", rowId: "r" });

test("comparison: frontier tier, verified citations on both sides, resolution names rung and approval letter", async () => {
  const { cell: c } = await cmpCell("TLV-US-P4-0001", "Magnesium stearate");
  assert.equal(c.status, "ok");
  assert.equal(c.tier, "frontier");
  assert.deepEqual(c.citations.map((x) => x.docId), ["TLV-US-P4-0001", "TLV-US-SPEC-0006"]);
  assert.ok(c.citations.every((x) => x.verified));
  assert.match(c.resolution!, /^Compared with TLV-US-SPEC-0006 v2\.0.*approved by AP-TLV-0006.*eCTD history of NDA 214567/);
  assert.ok(c.note);
});

test("comparison: item missing from the current spec -> onMissing, one filing citation, searchedScope for the spec", async () => {
  const { cell: c } = await cmpCell("RVS-US-P4-0015", "Iron oxide red");
  assert.equal(c.status, "ok");
  assert.deepEqual(c.value, { choice: "no spec found" });
  assert.deepEqual(c.citations.map((x) => x.docId), ["RVS-US-P4-0015"]);
  assert.match(c.searchedScope!, /RVS-US-SPEC-0015 v3\.0 \(1 page\)/);
  // The deleted older spec that DID list it must not have been used.
  assert.match(c.resolution!, /0013/);
  assert.doesNotMatch(c.resolution!, /RVS-US-SPEC-0008 v/);
});

test("comparison: pending variation is reported alongside the approved spec", async () => {
  const { cell: c } = await cmpCell("ZPR-US-P4-0010", "Hypromellose");
  assert.equal(c.status, "ok");
  assert.deepEqual(c.citations.map((x) => x.docId), ["ZPR-US-P4-0010", "ZPR-US-SPEC-0010", "ZPR-US-SPEC-0014"]);
  assert.match(c.resolution!, /A newer version, ZPR-US-SPEC-0014 v3\.0 \(seq 0014\), was submitted on 4 Nov 2026/);
  assert.match(c.resolution!, /Against the newer version, the answer would be: /);
});

test("comparison: citing only the filing without declaring the spec absent is invalid", async () => {
  const { cell: c, job } = await cmpCell("TLV-US-P4-0001", "Magnesium stearate", { vsSpec: { frontier: "no-citation" } });
  assert.equal(c.status, "unverified");
  assert.equal(job.attempts, 2); // frontier-routed cells get one retry on an invalid response
});

test("comparison: a choice outside the list is rejected", async () => {
  const { cell: c, attempts } = await cmpCell("TLV-US-P4-0001", "Magnesium stearate", { vsSpec: { frontier: "bad-choice" } });
  assert.equal(c.status, "unverified");
  assert.match(attempts[0].reasons.join(" "), /not one of the allowed choices/);
});

test("comparison: cache key changes when the resolved spec changes", async () => {
  const a = await cmpCell("TLV-US-P4-0001", "Magnesium stearate");
  const b = await cmpCell("TLV-EU-P4-0000", "Magnesium stearate");
  assert.notEqual(a.job.cacheKey, b.job.cacheKey);
});

test("onMissing / onAmbiguous must be choices of a comparison question", () => {
  const e = validateReview({ ...cmc, questions: cmc.questions.map((q) =>
    q.id === "vsSpec" ? { ...q, onMissing: "absent" } : q.id === "grade" ? { ...q, onAmbiguous: "x" } : q) });
  assert.ok(e.some((x) => /onMissing "absent" must be one of/.test(x)));
  assert.ok(e.some((x) => /onAmbiguous only applies to a comparison/.test(x)));
});

test("choice colours: first = success, onMissing/onAmbiguous = warning, config override, rest = danger (flagged)", async () => {
  const { choiceIntent, isFlagged } = await import("../src/intents.ts");
  assert.equal(choiceIntent(vsSpec, "consistent"), "success");
  assert.equal(choiceIntent(vsSpec, "no spec found"), "warning");
  assert.equal(choiceIntent(vsSpec, "not comparable"), "warning");
  assert.equal(choiceIntent(vsSpec, "different market"), "none"); // legitimate difference: must not be flagged
  assert.equal(isFlagged(vsSpec, "broader than spec"), true);
  assert.equal(isFlagged(vsSpec, "different market"), false);
});

test("comparison: onMissing answer without the absent flag is accepted when it cites only the row's document", async () => {
  class Forgetful extends MockModel {
    override async answer(req: Parameters<MockModel["answer"]>[0]) {
      const r = await super.answer(req);
      if (r.answer?.compareSideAbsent) r.answer = { ...r.answer, compareSideAbsent: false };
      return r;
    }
  }
  const { cell: c } = await runCell({ index, model: new Forgetful(), question: vsSpec, unit: unitOf("RVS-US-P4-0015"),
    row: { key: "Peppermint flavour", column: "Excipient" }, runId: "t", rowId: "r" });
  assert.equal(c.status, "ok");
  assert.deepEqual(c.value, { choice: "no spec found" });
});

test("comparison with nothing to compare against: answered from config, no model call", async () => {
  const { loadTemplates } = await import("../src/catalog.ts");
  const ha = loadTemplates().find((t) => t.id === "ha-commitments")!;
  // Look only for our own submissions (the v3 lookup): HA-L06 has none, so there is nothing to compare against.
  // (From v4 the template also looks at later approval letters, and the synthetic library has one.)
  const base = ha.questions.find((q) => q.id === "met")!;
  const met = { ...base, compareTo: { from: "related" as const, docType: "submission", sameProduct: true as const } };
  const m = new MockModel();
  const rowCitation = { docId: "HA-L06", docVersion: "1.0", chunkId: "HA-L06@1.0#p1.c1", page: 1, charStart: 0, charEnd: 10, quote: "x", verified: true };
  const { cell: c, attempts } = await runCell({ index, model: m, question: met, unit: unitOf("HA-L06"),
    row: { key: "Revised dissolution criterion", column: "Request", citation: rowCitation }, runId: "t", rowId: "r" });
  assert.equal(m.calls.length, 0);
  assert.equal(attempts.length, 0);
  assert.deepEqual(c.value, { choice: met.onMissing });
  assert.equal(c.citations.length, 1);
  assert.match(c.searchedScope!, /No submission for this product/);
});

test("a run that fails stops starting cells and never reports progress after the failure", async () => {
  // A model that breaks on its 5th call (an error the engine does not turn into a cell result).
  class Breaks extends MockModel {
    n = 0;
    override async answer(req: Parameters<MockModel["answer"]>[0]) {
      if (++this.n === 5) throw new Error("model went away");
      await new Promise((r) => setTimeout(r, 5));
      return super.answer(req);
    }
  }
  const model = new Breaks();
  const events: number[] = [];
  let failedAt = 0;
  await assert.rejects(runReview({ review: cmc, index, model, onProgress: () => events.push(Date.now()) })
    .catch((e) => { failedAt = Date.now(); throw e; }), /model went away/);
  const callsAtFailure = model.n;
  await new Promise((r) => setTimeout(r, 100)); // let in-flight cells settle
  assert.ok(events.every((t) => t <= failedAt), "no progress after the run failed");
  assert.ok(model.n - callsAtFailure <= 64, "no new cells start after the failure (only those already in flight finish)");
});

test("an item whose due date is the letter's own deadline is not counted as an overdue item", async () => {
  const { summarize } = await import("../src/summary.ts");
  const ok = (value: unknown) => ({ status: "ok", value, citations: [] });
  const review = { questions: [
    { id: "requests", name: "Request", ask: "x", answer: "list" },
    { id: "due", name: "Due date", ask: "x", answer: "date" },
    { id: "resubmitBy", name: "Resubmission deadline", ask: "x", answer: "date", perDocument: true },
    { id: "met", name: "Met?", ask: "x", answer: "choice", choices: ["met", "not met"], intents: { met: "success" } },
  ], splitBy: "requests" } as never;
  const run = { rows: [{ rowId: "L::a", unitId: "L", key: "a" }, { rowId: "L::b", unitId: "L", key: "b" }],
    cells: { L: { resubmitBy: ok({ date: "2025-01-01" }) },
      "L::a": { due: ok({ date: "2025-01-01" }), met: ok({ choice: "not met" }) },
      "L::b": { due: ok({ date: "2025-06" }), met: ok({ choice: "not met" }) } } } as never;
  const s = summarize(review, run, "2026-12-02");
  assert.equal(s.overdue, 1);    // only item b's own date
  assert.equal(s.docOverdue, 1); // the letter's deadline, once
});
