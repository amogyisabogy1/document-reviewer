// Run questions of a review across its documents. Generic: the review is just data.
import { randomUUID } from "node:crypto";
import type { Cell, CellJob, Question, Review } from "../../schema/types.ts";
import type { Index } from "../db.ts";
import type { ModelClient } from "../model/types.ts";
import { resolveDocuments, type Unit } from "../selectors.ts";
import { runCell, type AttemptLog, type CellOutcome } from "./cell.ts";
import { DEFAULT_ROUTING, type Routing, type Store } from "./store.ts";

export type Row = {
  rowId: string; unitId: string;
  key?: string;            // the split value, e.g. one excipient
  splitCitation?: Cell["citations"][number];
  blocked?: string;        // set when the unit's split question did not produce rows
};

export type RunResult = {
  runId: string; reviewId: string; model: string; startedAt: string;
  costUSD?: number;        // spent by this run (cache hits cost nothing)
  routing: Routing;
  cachedCells: string[];   // `${rowId}|${questionId}` served from the cache: no model call, no new tokens
  scope: { confirmed: boolean; note: string; units: string[] };
  rows: Row[];
  splitCells: Record<string, Cell>;                 // unitId -> the splitBy cell
  cells: Record<string, Record<string, Cell>>;      // rowId -> questionId -> cell (perDocument questions: unitId -> ...)
  jobs: CellJob[];
  attempts: Record<string, AttemptLog[]>;           // `${rowId}|${questionId}` -> model attempts (audit)
};

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

export async function runReview(opts: {
  review: Review; index: Index; model: ModelClient;
  questionIds?: string[];       // default: all non-split questions
  unitFilter?: (u: Unit) => boolean;
  concurrency?: number;
  onProgress?: (done: number, total: number, phase: string) => void;
  runId?: string;          // pass an existing runId to resume it
  maxCostUSD?: number;     // stop starting new cells once this much has been spent (the run can be resumed)
  routing?: Routing;
  store?: Store;
}): Promise<RunResult> {
  const { review, index, model } = opts;
  const scope = resolveDocuments(review.documents, index);
  const units = opts.unitFilter ? scope.units.filter(opts.unitFilter) : scope.units;
  const run: RunResult = {
    runId: opts.runId ?? randomUUID(), reviewId: review.id, model: model.name, startedAt: new Date().toISOString(),
    routing: opts.routing ?? DEFAULT_ROUTING, cachedCells: [],
    scope: { confirmed: scope.confirmed, note: scope.note, units: units.map((u) => u.unitId) },
    rows: [], splitCells: {}, cells: {}, jobs: [], attempts: {},
  };
  // Cells in flight per run. The real ceiling is the shared limit on Claude calls (src/model/anthropic.ts).
  const conc = opts.concurrency ?? 64;
  const split = review.splitBy ? review.questions.find((q) => q.id === review.splitBy)! : undefined;
  let spent = 0;
  const note = (o: CellOutcome, rowId: string, qid: string) => {
    if (o.fromCache) { run.cachedCells.push(`${rowId}|${qid}`); return; }
    spent += o.attempts.reduce((n, a) => n + (a.costUSD ?? 0), 0);
    run.costUSD = spent;
  };
  // Once any cell fails the run, no new cell starts and in-flight cells stop reporting progress.
  let failure: unknown;
  const guard = () => { if (failure) throw failure; if (opts.maxCostUSD != null && spent > opts.maxCostUSD) throw new Error(`budget of $${opts.maxCostUSD} reached ($${spent.toFixed(2)} spent); resume to continue`); };
  opts.store?.startRun({ runId: run.runId, reviewId: review.id, model: model.name, routing: run.routing, startedAt: run.startedAt, review });
  let done = 0, total = 0;
  const tick = (phase: string) => { if (!failure) opts.onProgress?.(++done, total, phase); };

  const qs: Question[] = review.questions.filter((q) => q.id !== review.splitBy &&
    (!opts.questionIds || opts.questionIds.includes(q.id)));
  // perDocument questions (only with splitBy) are asked once per document: their "row" is the document itself,
  // with no item context, and the cell is stored under the unit id.
  const perDoc = (q: Question) => !!split && q.perDocument === true;
  const unitById = new Map(units.map((u) => [u.unitId, u]));
  const answer = async (row: Row, q: Question) => {
    guard();
    const out = await runCell({ index, model, question: q, unit: unitById.get(row.unitId)!, runId: run.runId,
      rowId: row.rowId, row: row.key ? { key: row.key, column: split!.name, citation: row.splitCitation } : undefined, routing: run.routing, store: opts.store });
    note(out, row.rowId, q.id);
    (run.cells[row.rowId] ??= {})[q.id] = out.cell;
    run.jobs.push(out.job);
    run.attempts[`${row.rowId}|${q.id}`] = out.attempts;
    tick("answering");
  };

  try {
  if (split) {
    // With splitBy, each unit's list answer becomes its rows; a unit whose list is not a verified answer still gets
    // one row, marked blocked, so it never silently disappears. A document's cells start as soon as its own rows
    // are known: no document waits for the slowest list in the run.
    total = units.length;
    await pool(units, conc, async (u) => {
      guard();
      const out = await runCell({ index, model, question: split, unit: u, runId: run.runId, rowId: u.unitId, routing: run.routing, store: opts.store });
      note(out, u.unitId, split.id);
      run.splitCells[u.unitId] = out.cell;
      run.jobs.push(out.job);
      run.attempts[`${u.unitId}|${split.id}`] = out.attempts;
      const rows: Row[] = [];
      if (out.cell.status === "ok") {
        // An item listed twice (talc in the core and the coat) is one row: its rowId and cells would collide.
        const seen = new Set<string>();
        const items = (out.cell.value as { items: string[] }).items
          .filter((k) => { const n = k.trim().toLowerCase(); return !seen.has(n) && !!seen.add(n); });
        for (const key of items) {
          const cit = out.cell.citations.find((c) => c.quote.toLowerCase().includes(key.toLowerCase())) ?? out.cell.citations[0];
          rows.push({ rowId: `${u.unitId}::${key}`, unitId: u.unitId, key, splitCitation: cit });
        }
      } else {
        rows.push({ rowId: u.unitId, unitId: u.unitId, blocked: `${split.name}: ${out.cell.status}` });
      }
      run.rows.push(...rows);
      const open = rows.filter((r) => !r.blocked);
      const work = [
        ...(open.length ? qs.filter(perDoc).map((q) => ({ row: { rowId: u.unitId, unitId: u.unitId } as Row, q })) : []),
        ...open.flatMap((row) => qs.filter((q) => !perDoc(q)).map((q) => ({ row, q }))),
      ];
      total += work.length;
      tick(`building rows (${split.name})`);
      await pool(work, conc, ({ row, q }) => answer(row, q));
    });
  } else {
    for (const u of units) run.rows.push({ rowId: u.unitId, unitId: u.unitId });
    const work = run.rows.flatMap((row) => qs.map((q) => ({ row, q })));
    total = work.length;
    await pool(work, conc, ({ row, q }) => answer(row, q));
  }
  run.rows.sort((a, b) => a.rowId.localeCompare(b.rowId));
  } catch (e) {
    failure ??= e;
    opts.store?.finishRun(run.runId, "failed");
    throw e;
  }
  opts.store?.finishRun(run.runId, "done");
  return run;
}
