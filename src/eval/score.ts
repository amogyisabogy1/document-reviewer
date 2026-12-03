// Score completed runs of the sample reviews against fixtures/corpus/ground_truth.json (planted answers).
//
// Headline lines (as the spec asks):
//   planted findings found    every planted case, scored by its own rule (see PLANT_RULES)
//   false positives           a flagged answer (danger intent) where the ground truth is not flagged
//   citations verified        every citation the model claimed in its final attempt, re-verified here
//   citations supporting      a verified quote that overlaps the ground truth's evidence for that cell
//   not_found correct         cells the ground truth says are absent, answered not_found
//   tokens used               all attempts, including retries and escalations
//
// "Supporting" is measured mechanically, not by a model: the quote must come from the document the
// ground truth names (where it names one) and share most of its words with the ground-truth evidence.
// It catches a real sentence attached to the wrong claim; it can miss a valid alternative wording.
import type { Cell, Question, Review } from "../../schema/types.ts";
import type { Index } from "../db.ts";
import type { RunResult } from "../engine/run.ts";
import { isFlagged } from "../intents.ts";
import { verifyQuote } from "../verify.ts";

type GT = any; // ground_truth.json is generated; shapes are documented in scripts/gen_corpus.py

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const tight = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const words = (s: string) => new Set(norm(s).match(/[a-z0-9]+(?:[.,][0-9]+)?/g) ?? []);
const ints = (s: string) => new Set((s.match(/\d+/g) ?? []).map(Number));

/** Share of the quote's words found in the evidence (or the other way round, for short evidence). */
export function overlap(quote: string, evidence: string): number {
  const q = words(quote), e = words(evidence);
  if (!q.size || !e.size) return 0;
  const inter = [...q].filter((w) => e.has(w)).length;
  return Math.max(inter / q.size, inter / e.size);
}
const SUPPORT = 0.6;

const flat = (c: Cell) => JSON.stringify(c.value);
const text = (c: Cell) => (c.value as { text?: string })?.text ?? "";
const items = (c: Cell) => ((c.value as { items?: string[] })?.items ?? []);
const table = (c: Cell) => (c.value as { rows?: string[][] })?.rows ?? [];

type Expect = {
  absent?: boolean;                   // ground truth: the answer does not exist
  correct?: (c: Cell) => boolean;     // is the value right
  evidence?: { docIds?: string[]; texts: string[] }; // what a supporting quote should look like
  flaggedExpected?: boolean;          // for choice questions
};

function expectations(gt: GT, review: Review, rowId: string, qid: string, key = review.id): Expect | null {
  const R = gt.reviews[key];
  if (!R) return null;
  if (key === "cmc-excipient-grade") {
    const g = R.rows.find((r: any) => r.rowId === rowId);
    if (!g) return null;
    switch (qid) {
      case "grade": return { correct: (c) => norm(text(c)).includes(norm(g.grade.value).replace(/\.$/, "")),
        evidence: { docIds: [g.docId], texts: g.grade.evidence } };
      case "justification": return { correct: (c) => overlap(text(c), g.justification.evidence) >= 0.5,
        evidence: { docIds: [g.docId], texts: [g.justification.evidence] } };
      case "guidance": return { correct: (c) => g.guidance.every((x: string) => items(c).some((i) => tight(i).includes(tight(x)))),
        evidence: { docIds: [g.docId], texts: [`Guidance cited: ${g.guidance.join("; ")}.`, ...g.guidance] } };
      case "vsSpec": return { correct: (c) => (c.value as { choice: string }).choice === g.vsSpec.expected,
        flaggedExpected: g.vsSpec.flagged,
        evidence: { docIds: [g.docId, g.vsSpec.specDocId, g.vsSpec.pendingVariation?.docId].filter(Boolean),
          texts: [...g.grade.evidence, `${g.excipient} ${g.vsSpec.specGrade ?? ""}`, `${g.excipient} ${g.vsSpec.pendingVariation?.grade ?? ""}`] } };
    }
  }
  if (key === "ha-commitments") {
    const g = R.rows.find((r: any) => r.rowId === rowId);
    if (!g) return null;
    const cs = g.commitments;
    switch (qid) {
      case "commitment": return { correct: (c) => cs.some((x: any) => overlap(text(c), x.text) >= 0.5),
        evidence: { docIds: [g.docId], texts: cs.map((x: any) => x.text) } };
      case "due": return { correct: (c) => (c.value as { date: string }).date === cs[0].due,
        evidence: { docIds: [g.docId], texts: cs.map((x: any) => x.dueEvidence) } };
      case "met": return { correct: (c) => (c.value as { choice: string }).choice === g.met.expected,
        flaggedExpected: ["not met", "partially met"].includes(g.met.expected),
        evidence: { texts: [...cs.map((x: any) => x.text)] } };
      case "owner": return g.owner.expected == null ? { absent: true }
        : { correct: (c) => norm(text(c)).includes(norm(g.owner.expected.split(",")[0].split(" ").pop()!)),
          evidence: { docIds: [g.docId], texts: [g.owner.expected, `Attention: ${g.owner.expected}`] } };
    }
  }
  if (key === "stability-protocols") {
    const g = R.rows.find((r: any) => r.rowId === rowId);
    if (!g) return null;
    const bundle = [g.expectedBundle.protocol, ...g.expectedBundle.amendments];
    switch (qid) {
      case "storage": return { correct: (c) => g.storage.every(([, sp]: [string, string]) =>
        tight(flat(c)).includes(tight(sp.split("/")[0]).replace(/±.*/, ""))),
        evidence: { docIds: bundle, texts: g.storage.map((r: string[]) => r.join(" ")) } };
      case "timepoints": return { correct: (c) => Object.entries(g.timepoints as Record<string, string>).every(([cond, tp]) => {
        const want = ints(tp);
        const key = cond.split(" ")[0].toLowerCase();
        const cands = table(c).filter((r) => r.join(" ").toLowerCase().includes(key));
        // Judge the cell that holds the schedule (a list starting at 0), not notes or source columns.
        const sched = (r: string[]) => r.find((x) => /^\s*0\s*[,;]/.test(x)) ?? r.join(" ");
        return cands.some((r) => [...want].every((n) => ints(sched(r)).has(n)) &&
          (!g.timepointsBeforeAmendment || ![...ints(g.timepointsBeforeAmendment[cond] ?? "")].some((n) => !want.has(n) && ints(sched(r)).has(n))));
      }), evidence: { docIds: bundle, texts: Object.entries(g.timepoints).map(([k, v]) => `${k} ${v}`) } };
      case "criteria": return { correct: (c) => g.criteria.every(([t, lim]: [string, string]) =>
        tight(flat(c)).includes(tight(t)) && [...ints(lim)].every((n) => ints(flat(c)).has(n))),
        evidence: { docIds: bundle, texts: g.criteria.map((r: string[]) => r.join(" ")) } };
      case "deviations": return g.deviations.status === "not_found" ? { absent: true }
        : { correct: (c) => g.deviations.expected.every((d: any) => items(c).some((i) => i.includes(d.id) || overlap(i, d.text) >= 0.4)),
          evidence: { docIds: g.deviations.expected.map((d: any) => d.sourceDocId), texts: g.deviations.expected.map((d: any) => d.text) } };
      case "bracketing": return g.bracketing.status === "not_found" ? { absent: true }
        : { correct: (c) => overlap(text(c), g.bracketing.expected) >= 0.4, evidence: { docIds: bundle, texts: [g.bracketing.expected] } };
      case "commitment": return { correct: (c) => overlap(text(c), g.commitment.expected) >= 0.5,
        evidence: { docIds: [g.commitment.sourceDocId], texts: [g.commitment.expected] } };
    }
  }
  return null;
}

// How each planted case counts as "found".
const PLANT_RULES: Record<string, (cell: (rowId: string, q: string) => Cell | undefined, rowId: string, gt: GT) => boolean> = {
  C: (cell, r, gt) => choiceIs(cell(r, "vsSpec"), gtRow(gt, "cmc-excipient-grade", r).vsSpec.expected),
  NS: (cell, r) => choiceIs(cell(r, "vsSpec"), "no spec found"),
  NC: (cell, r) => choiceIs(cell(r, "vsSpec"), "not comparable"),
  PD: (cell, r, gt) => choiceIs(cell(r, "met"), "not met") &&
    (cell(r, "due")?.value as { date?: string })?.date === gtRow(gt, "ha-commitments", r).commitments[0].due,
  PM: (cell, r) => choiceIs(cell(r, "met"), "partially met"),
  NO: (cell, r) => cell(r, "owner")?.status === "not_found",
  BR: (cell, r) => cell(r, "bracketing")?.status === "not_found",
  AM: (cell, r, gt) => { const c = cell(r, "timepoints"); const e = c && expectations(gt, { id: "stability-protocols" } as Review, r, "timepoints"); return !!(c?.status === "ok" && e?.correct?.(c)); },
};
const gtRow = (gt: GT, rid: string, rowId: string) => gt.reviews[rid].rows.find((x: any) => x.rowId === rowId);
const choiceIs = (c: Cell | undefined, v: string) => c?.status === "ok" && (c.value as { choice: string }).choice === v;

export type Score = {
  plants: { id: string; rowId: string; found: boolean }[];
  falsePositives: { rowId: string; qid: string; got: string }[];
  legitDifferenceFlagged: number;
  citations: { claimed: number; verified: number; checked: number; supporting: number };
  notFound: { expected: number; correct: number; wrong: { rowId: string; qid: string }[] };
  perQuestion: Record<string, { n: number; ok: number; correct: number; notFound: number; unverified: number }>;
  rows: { expected: number; built: number; missing: string[]; extra: string[] };
  tokens: number;
};

export function score(gt: GT, review: Review, run: RunResult, index: Index, key = review.id): Score {
  const cell = (rowId: string, qid: string) => run.cells[rowId]?.[qid];
  const s: Score = { plants: [], falsePositives: [], legitDifferenceFlagged: 0,
    citations: { claimed: 0, verified: 0, checked: 0, supporting: 0 },
    notFound: { expected: 0, correct: 0, wrong: [] }, perQuestion: {}, rows: { expected: 0, built: run.rows.length, missing: [], extra: [] },
    tokens: 0 };
  // Tokens actually spent by this run: cells served from the cache cost nothing.
  const cached = new Set(run.cachedCells ?? []);
  for (const [rowId, qs] of Object.entries(run.cells)) for (const [qid, c] of Object.entries(qs)) if (!cached.has(`${rowId}|${qid}`)) s.tokens += c.tokensUsed;
  for (const [unitId, c] of Object.entries(run.splitCells)) if (!cached.has(`${unitId}|${review.splitBy}`)) s.tokens += c.tokensUsed;

  const gtRows: string[] = gt.reviews[key]?.rows.map((r: any) => r.rowId) ?? [];
  const built = new Set(run.rows.map((r) => r.rowId));
  s.rows.expected = gtRows.length;
  s.rows.missing = gtRows.filter((r) => !built.has(r));
  s.rows.extra = [...built].filter((r) => gtRows.length && !gtRows.includes(r));

  for (const p of gt.plants.filter((p: any) => p.review === key)) {
    const kind = p.id.split("-")[0].replace(/\d+$/, "");
    if (kind === "DM") { // legitimate difference: it must NOT be flagged
      const c = cell(p.rowId, "vsSpec");
      if (c?.status === "ok" && isFlagged(review.questions.find((q) => q.id === "vsSpec")!, (c.value as { choice: string }).choice)) s.legitDifferenceFlagged++;
      continue;
    }
    s.plants.push({ id: p.id, rowId: p.rowId, found: built.has(p.rowId) && PLANT_RULES[kind](cell, p.rowId, gt) });
  }

  for (const row of run.rows) for (const q of review.questions) {
    if (q.id === review.splitBy) continue;
    const c = cell(row.rowId, q.id);
    const pq = (s.perQuestion[q.id] ??= { n: 0, ok: 0, correct: 0, notFound: 0, unverified: 0 });
    const e = expectations(gt, review, row.rowId, q.id, key);
    if (!c) continue;
    pq.n++;
    if (c.status === "ok") pq.ok++; else if (c.status === "not_found") pq.notFound++; else pq.unverified++;

    // Citations: re-verify everything the final attempt claimed.
    const atts = run.attempts[`${row.rowId}|${q.id}`] ?? [];
    const last = atts[atts.length - 1];
    for (const cl of last?.claimed?.citations ?? []) {
      s.citations.claimed++;
      if (verifyQuote(index.chunk(cl.chunkId), cl.quote).verified) s.citations.verified++;
    }
    if (!e) continue;
    if (e.absent) {
      s.notFound.expected++;
      if (c.status === "not_found") s.notFound.correct++;
      continue;
    }
    if (c.status === "not_found") s.notFound.wrong.push({ rowId: row.rowId, qid: q.id });
    if (c.status !== "ok") continue;
    if (e.correct?.(c)) pq.correct++;
    if (q.answer === "choice" && isFlagged(q, (c.value as { choice: string }).choice) && e.flaggedExpected === false) {
      s.falsePositives.push({ rowId: row.rowId, qid: q.id, got: (c.value as { choice: string }).choice });
    }
    if (e.evidence) for (const ci of c.citations) {
      s.citations.checked++;
      const docOk = !e.evidence.docIds || e.evidence.docIds.includes(ci.docId);
      if (docOk && e.evidence.texts.some((t) => t && overlap(ci.quote, t) >= SUPPORT)) s.citations.supporting++;
    }
  }
  return s;
}

export type { Question };
