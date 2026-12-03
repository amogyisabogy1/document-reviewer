// Counts shown on the reviews list and the top of a review's output page. Pure: used by server and UI.
import type { Cell, Question, Review } from "../schema/types.ts";
import type { RunResult } from "./engine/run.ts";
import { choiceIntent, type ChoiceIntent } from "./intents.ts";
import { MODELS, PRICES } from "./model/pricing.ts";

export type Summary = {
  rows: number; cells: number; ok: number; notFound: number; unverified: number; blockedRows: number;
  flagged: number;                         // cells needing review: a danger choice or unverified
  overdue: number;                         // past due dates on rows that are not settled (display logic, not stored)
  docOverdue: number;                      // documents whose own (perDocument) date has passed and are not settled
  choices: { questionId: string; question: string; choice: string; intent: ChoiceIntent; count: number }[];
};

/** A row is settled when one of its option answers is a good outcome (e.g. "met"). Its due date is then
 *  history, not something overdue. "Not met", "partially met" and "cannot determine" leave it open. */
export function rowSettled(questions: Question[], cellOf: (qid: string) => Cell | undefined): boolean {
  return questions.some((q) => {
    const c = q.answer === "choice" ? cellOf(q.id) : undefined;
    return c?.status === "ok" && choiceIntent(q, (c.value as { choice: string }).choice) === "success";
  });
}

/** A document is settled when any of its rows is (e.g. a letter whose items were met after approval). */
export const unitSettled = (review: Pick<Review, "questions">, run: Pick<RunResult, "rows" | "cells">, unitId: string) =>
  run.rows.some((r) => r.unitId === unitId && rowSettled(review.questions, (id) => run.cells[r.rowId]?.[id]));

/** A row's date is not its own deadline when the row is settled, or when the date is the document's own date for
 *  this review (e.g. a letter item whose "due date" is the letter's resubmission deadline). That deadline is counted
 *  once per document (docOverdue) instead of once for every item that repeats it. */
export function rowDateSettled(review: Pick<Review, "questions">, run: Pick<RunResult, "cells">, row: { rowId: string; unitId: string }, q: Question): boolean {
  if (q.answer !== "date" || q.perDocument) return false;
  if (rowSettled(review.questions, (id) => run.cells[row.rowId]?.[id])) return true;
  const c = run.cells[row.rowId]?.[q.id];
  if (c?.status !== "ok") return false;
  const d = (c.value as { date: string }).date;
  return review.questions.some((p) => {
    const dc = p.perDocument && p.answer === "date" ? run.cells[row.unitId]?.[p.id] : undefined;
    return dc?.status === "ok" && (dc.value as { date: string }).date === d;
  });
}

/** Overdue: a date answer before today, on a row that is not settled. */
export const isOverdueCell = (q: Question, c: Cell | undefined, today: string, settled = false) =>
  !settled && q.answer === "date" && c?.status === "ok" && endOf((c.value as { date: string }).date) < today;
/** A month-only date ("2026-10") is due at the end of that month. */
const endOf = (d: string) => d.length === 7 ? `${d}-31` : d;

export function summarize(review: Review, run: RunResult, today: string): Summary {
  const s: Summary = { rows: run.rows.length, cells: 0, ok: 0, notFound: 0, unverified: 0, flagged: 0, overdue: 0, docOverdue: 0,
    blockedRows: run.rows.filter((r) => r.blocked).length, choices: [] };
  const counts = new Map<string, Summary["choices"][number]>();
  const perDoc = (q: Question) => !!review.splitBy && q.perDocument === true;
  for (const unitId of review.splitBy ? new Set(run.rows.map((r) => r.unitId)) : []) for (const q of review.questions.filter(perDoc)) {
    const c = run.cells[unitId]?.[q.id];
    if (!c) continue;
    s.cells++;
    if (c.status === "ok") s.ok++; else if (c.status === "not_found") s.notFound++; else { s.unverified++; s.flagged++; }
    if (isOverdueCell(q, c, today, unitSettled(review, run, unitId))) s.docOverdue++;
  }
  for (const row of run.rows) for (const q of review.questions) {
    if (q.id === review.splitBy || perDoc(q)) continue;
    const settled = rowDateSettled(review, run, row, q);
    const c = run.cells[row.rowId]?.[q.id];
    if (!c) continue;
    s.cells++;
    if (c.status === "ok") s.ok++; else if (c.status === "not_found") s.notFound++; else { s.unverified++; s.flagged++; }
    if (isOverdueCell(q, c, today, settled)) s.overdue++;
    if (c.status === "ok" && q.answer === "choice") {
      const choice = (c.value as { choice: string }).choice;
      const intent = choiceIntent(q, choice);
      if (intent === "danger") s.flagged++;
      const k = `${q.id}|${choice}`;
      const e = counts.get(k) ?? { questionId: q.id, question: q.name, choice, intent, count: 0 };
      e.count++; counts.set(k, e);
    }
  }
  const order: Record<ChoiceIntent, number> = { danger: 0, warning: 1, none: 2, success: 3 };
  s.choices = [...counts.values()].sort((a, b) => order[a.intent] - order[b.intent] || b.count - a.count);
  return s;
}

// ── Cost ──
// What a run cost, and what it would have cost with every answer on the most capable model. Counted from every
// model attempt recorded in the run (answers served from the cache keep the attempts that produced them), so a
// resumed or partly cached run still shows its full cost. The counterfactual reprices fast-model attempts at the
// frontier model's input price ratio; Haiku 5.5 and Opus 5.5 differ by the same factor on every token type.
export type RunCost = { actual: number; allFrontier: number; attempts: number; frontierShare: number };
export function runCost(run: Pick<RunResult, "attempts">): RunCost {
  const ratio = PRICES[MODELS.frontier].in / PRICES[MODELS.small].in;
  let actual = 0, allFrontier = 0, attempts = 0, frontier = 0;
  for (const list of Object.values(run.attempts ?? {})) for (const a of list) {
    const c = a.costUSD ?? 0;
    actual += c; attempts++;
    if (a.tier === "frontier") { allFrontier += c; frontier += c; } else allFrontier += c * ratio;
  }
  return { actual, allFrontier, attempts, frontierShare: actual ? frontier / actual : 0 };
}
