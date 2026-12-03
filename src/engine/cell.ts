// One cell: retrieve -> ask the model -> validate -> verify every quote -> maybe retry once.
// Nothing here knows which review it is running.
import { createHash } from "node:crypto";
import type { Cell, CellJob, Chunk, Citation, DocumentMeta, Question } from "../../schema/types.ts";
import type { Index } from "../db.ts";
import { resolveRelated, type Resolution } from "../resolve.ts";
import { retrieve, retrieveCompared, type Retrieved } from "../retrieve.ts";
import type { Unit } from "../selectors.ts";
import { verifyQuote } from "../verify.ts";
import type { ModelAnswer, ModelClient, ModelRequest, Side, Tier } from "../model/types.ts";
import type { Routing, Store } from "./store.ts";

export type AttemptLog = {
  tier: Tier; model: string; tokensUsed: number; costUSD?: number;
  outcome: "ok" | "not_found" | "invalid" | "error";
  reasons: string[];               // why it was invalid; empty when ok
  claimed: ModelAnswer | null;     // what the model said, kept for audit; never shown as a value
};

export type CellContext = {
  index: Index; model: ModelClient; question: Question; unit: Unit;
  row?: { key: string; column: string; citation?: Citation };  // citation: where the row's item was found
  runId: string; rowId: string;
  routing?: Routing;   // "all-frontier" exists only so the eval can price the routing rule
  store?: Store;       // durable jobs + result cache
};

export type CellOutcome = { cell: Cell; job: CellJob; attempts: AttemptLog[]; fromCache?: boolean };

// Bump when validation or verification rules change, so cached cells judged under old rules are not reused.
export const ENGINE_VERSION = 2;

// Redaction marks: FDA FOIA exemptions "(b) (4)", explicit [REDACTED], or blacked-out runs.
const REDACTED = /\(b\)\s*\(\d\)|\[redacted\]|█{2,}/i;

export type Route = { tier: Tier; reason: string };

/** Which model answers first, and why. Decided from things the engine can measure, not by another model call. */
export function routeFor(index: Index, q: Question, routing: Routing = "tiered", rt?: Retrieved, cmp?: Compared): Route {
  if (routing === "all-frontier") return { tier: "frontier", reason: "every answer in this run used the most capable model" };
  if (routing === "all-small") return { tier: "small", reason: "every answer in this run used the fast model" };
  if (q.stakes === "high") return { tier: "frontier", reason: "the question is marked high stakes" };
  if (routing === "tiered") {
    return q.compareTo ? { tier: "frontier", reason: "comparisons use the most capable model" }
      : { tier: "small", reason: "a question about one document" };
  }
  if (!q.compareTo) return { tier: "small", reason: "a question about one document" };
  const chunks = [...(rt?.chunks ?? []), ...(cmp?.compared?.chunks ?? []), ...(cmp?.pending?.chunks ?? [])];
  const ocr = new Map<string, Set<number>>();
  const scanned = chunks.some((c) => {
    const k = `${c.docId}@${c.docVersion}`;
    if (!ocr.has(k)) ocr.set(k, new Set(index.pages(c.docId, c.docVersion).filter((p) => p.textSource === "ocr").map((p) => p.page)));
    return ocr.get(k)!.has(c.page);
  });
  if (scanned) return { tier: "frontier", reason: "part of the text is scanned (read by OCR)" };
  if (chunks.some((c) => REDACTED.test(c.text))) return { tier: "frontier", reason: "the text has redactions" };
  if ((cmp?.res.docs.length ?? 0) > 1) return { tier: "frontier", reason: "it compares against several documents" };
  return { tier: "small", reason: "a comparison of clean, fully readable text" };
}

type Compared = { res: Resolution; compared?: Retrieved; pending?: Retrieved };

export function cacheKeyFor(ctx: CellContext, cmp?: Compared, tier?: Tier): string {
  const pin = (ds: DocumentMeta[] = []) => ds.map((d) => `${d.docId}@${d.docVersion}#${d.contentHash}`).sort();
  return createHash("sha256").update(JSON.stringify({
    docs: ctx.unit.docs.map((d) => [d.docId, d.contentHash]).sort(),
    rowKey: ctx.row?.key ?? null,
    questionId: ctx.question.id,
    question: ctx.question,          // editing the ask must not serve an old answer
    compareTo: cmp ? { current: pin(cmp.res.docs), pending: pin(cmp.res.pending?.docs), status: cmp.res.status } : null,
    model: ctx.model.name,
    // Shared between routing rules whenever the first model is the one the original tiered rule would use, so
    // experiments only pay for (and only differ in) the cells they actually route differently. Original keys unchanged.
    routing: !tier || tier === (ctx.question.compareTo ? "frontier" : "small") ? "tiered" : `tier:${tier}`,
    engine: ENGINE_VERSION,
  })).digest("hex");
}

/** Check the value against the declared answer type. Returns reasons it is invalid. */
export function typeErrors(q: Question, v: unknown): string[] {
  const isStr = (x: unknown) => typeof x === "string" && x.trim().length > 0;
  switch (q.answer) {
    case "text": return isStr(v) ? [] : ["value is not a non-empty string"];
    case "date": {
      // YYYY-MM is allowed for deadlines given only as a month (FDA postmarketing dates read "Final Report
      // Submission: 10/2026"); the model must not invent a day.
      if (typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return [];
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return ["value is not a YYYY-MM-DD (or YYYY-MM) date"];
      const d = new Date(v + "T00:00:00Z");
      return !isNaN(+d) && d.toISOString().slice(0, 10) === v ? [] : ["value is not a real calendar date"];
    }
    case "list": return Array.isArray(v) && v.length > 0 && v.every(isStr) ? [] : ["value is not a non-empty list of strings"];
    case "table": {
      const t = v as { columns?: unknown; rows?: unknown };
      if (!t || !Array.isArray(t.columns) || !Array.isArray(t.rows) || !t.columns.length) return ["value is not a table"];
      const n = t.columns.length;
      return (t.rows as unknown[]).every((r) => Array.isArray(r) && r.length === n) ? [] : ["table rows do not match columns"];
    }
    case "choice": return q.choices!.includes(v as string) ? [] : [`"${String(v)}" is not one of the allowed choices`];
  }
}

// "Not found" written as an answer: "The chunks state no…", "Not specified", "None reported: all within spec".
// Only an answer that is nothing BUT an absence statement counts; "No grade-specific reason is given. The
// grade is stated as NF…" carries real information after the first sentence and is kept as a (partial) answer.
const ABSENT = /^\s*(none\b|no\b[^.]{0,80}\b(stated|specified|described|given|reported|mentioned|provided|found|identified)\b|not (stated|specified|described|given|reported|mentioned|provided|found)\b|the (chunks?|document|letter|section|text)\b[^.]{0,40}\b(do(es)? not|state[s]? no|describe[s]? no|give[s]? no|contain[s]? no))/i;

function onlyAbsence(text: string): boolean {
  const [first, ...rest] = text.trim().split(/(?<=[.;:!?])\s+/);
  if (!ABSENT.test(first)) return false;
  // "None reported: <why there is none>" is one statement of absence.
  if (/^\s*none\b/i.test(first)) return true;
  // Anything substantive after the absence clause ("…beyond asbestos control: the grade is USP…") is kept.
  return rest.join(" ").trim().length < 40;
}

/** True when the model answered only with a statement that the answer is absent. That is a not_found, not a value. */
export function saysAbsent(q: Question, v: unknown): boolean {
  if (q.answer === "choice" || q.answer === "date") return false;
  if (typeof v === "string") return onlyAbsence(v);
  if (Array.isArray(v)) return v.length > 0 && v.every((x) => typeof x === "string" && onlyAbsence(x));
  const rows = (v as { rows?: unknown[][] } | null)?.rows;
  if (Array.isArray(rows)) return rows.length > 0 && rows.every((r) => Array.isArray(r) && r.some((c) => typeof c === "string" && onlyAbsence(c)));
  return false;
}

/** Cell.value is never a bare string: every answer type has its own small object. */
export function wrap(q: Question, v: unknown): unknown {
  switch (q.answer) {
    case "text": return { text: v };
    case "date": return { date: v };
    case "list": return { items: v };
    case "table": return v;
    case "choice": return { choice: v };
  }
}

function compareSide(index: Index, q: Question, unit: Unit, rowKey?: string): Compared {
  const sel = q.compareTo!;
  if (sel.from !== "related") throw new Error(`compareTo selector "${sel.from}" is built in a later step`);
  const res = resolveRelated(index, sel, unit.docs[0]);
  const out: Compared = { res };
  if (res.docs.length) out.compared = retrieveCompared(index, res.docs, q, rowKey);
  if (res.pending?.docs.length) out.pending = retrieveCompared(index, res.pending.docs, q, rowKey);
  return out;
}

export async function runCell(ctx: CellContext): Promise<CellOutcome> {
  const out = await runCellInner(ctx);
  if (ctx.store && !out.fromCache) {
    ctx.store.job(out.job);
    if (out.job.status === "done") ctx.store.put(out.job.cacheKey, out.cell, out.attempts);
  }
  return out;
}

async function runCellInner(ctx: CellContext): Promise<CellOutcome> {
  const { index, model, question: q, unit } = ctx;
  const r = retrieve(index, unit.docs, q, ctx.row?.key);
  const cmp = q.compareTo ? compareSide(index, q, unit, ctx.row?.key) : undefined;
  const route = routeFor(index, q, ctx.routing, r, cmp);
  const tier0 = route.tier;
  const job: CellJob = { runId: ctx.runId, rowId: ctx.rowId, questionId: q.id, status: "running", attempts: 0,
    cacheKey: cacheKeyFor(ctx, cmp, tier0) };

  const hit = ctx.store?.cached(job.cacheKey);
  if (hit) {
    job.status = "done"; job.failureKind = hit.cell.status === "not_found" ? "absent" : undefined;
    ctx.store!.job(job, true);
    return { job, cell: hit.cell, attempts: hit.attempts, fromCache: true };
  }
  ctx.store?.job(job);

  if (!r.chunks.length) {
    job.status = "done"; job.failureKind = "retrieval";
    return { job, attempts: [], cell: { value: null, status: "not_found", citations: [],
      searchedScope: r.searchedScope, tier: tier0, tokensUsed: 0, ...(cmp ? { resolution: cmp.res.text } : {}) } };
  }

  // Every chunk the model may cite, tagged with its side. Citing anything else is rejected.
  // Nothing to compare against, and the engine already knows the answer (onMissing / onAmbiguous): no model call.
  // The row's own verified citation (where its item was found) is the evidence for the row side.
  if (cmp && cmp.res.status !== "resolved" && ctx.row?.citation?.verified) {
    const v = cmp.res.status === "ambiguous" ? q.onAmbiguous : q.onMissing;
    if (v) {
      job.status = "done";
      return { job, attempts: [], cell: { value: wrap(q, v), status: "ok", citations: [ctx.row.citation], tier: tier0, tokensUsed: 0,
        resolution: cmp.res.text, searchedScope: `There was nothing to compare against. ${cmp.res.text}`,
        note: "Answered without reading further, because there was nothing to compare against." } };
    }
  }

  const sent = new Map<string, { chunk: Chunk; side: Side; doc: DocumentMeta }>();
  const add = (rt: Retrieved | undefined, side: Side) => {
    if (!rt) return;
    const docOf = new Map(rt.docs.map((d) => [`${d.docId}@${d.docVersion}`, d]));
    for (const c of rt.chunks) sent.set(c.id, { chunk: c, side, doc: docOf.get(`${c.docId}@${c.docVersion}`)! });
  };
  add(r, "row"); add(cmp?.compared, "compared"); add(cmp?.pending, "pending");

  const comparedScope = cmp
    ? (cmp.compared ? cmp.compared.searchedScope : `There was nothing to compare against. ${cmp.res.text}`) : undefined;

  const req = (tier: Tier): ModelRequest => ({
    tier, question: q, row: ctx.row,
    chunks: [...sent.values()].map(({ chunk, side, doc }) => ({ id: chunk.id, docId: chunk.docId, docType: doc.docType,
      text: chunk.text, ...(cmp ? { side } : {}) })),
    ...(cmp ? { compare: { docType: (q.compareTo as { docType: string }).docType, resolution: cmp.res.text,
      hasCompared: !!cmp.compared, hasPending: !!cmp.pending } } : {}),
  });

  type Attempt = AttemptLog & { citations: Citation[]; value?: unknown; absent?: boolean };

  const attempt = async (tier: Tier): Promise<Attempt> => {
    job.attempts++;
    const res = await model.answer(req(tier));
    const base = { tier, model: res.model, tokensUsed: res.tokensUsed, costUSD: res.costUSD ?? 0, claimed: res.answer };
    if (!res.answer) return { ...base, outcome: "error", reasons: [res.error ?? "no answer"], citations: [] };
    const a = res.answer;
    if (!a.found || saysAbsent(q, a.value)) return { ...base, outcome: "not_found", reasons: [], citations: [] };

    const reasons: string[] = [];
    const citations: Citation[] = [];
    const bySide: Record<Side, number> = { row: 0, compared: 0, pending: 0 };
    for (const c of a.citations ?? []) {
      // Only chunks the model was actually shown count. A real chunk ID it was not given is a fabrication.
      const s = sent.get(c.chunkId);
      const v = verifyQuote(s?.chunk, c.quote);
      if (!s) { reasons.push(`cited chunk ${c.chunkId} was not among the chunks provided`); continue; }
      if (!v.verified) { reasons.push(v.reason!); continue; }
      bySide[s.side]++;
      citations.push({ docId: s.chunk.docId, docVersion: s.chunk.docVersion, chunkId: s.chunk.id, page: s.chunk.page,
        charStart: v.charStart!, charEnd: v.charEnd!, quote: c.quote, verified: true });
    }

    let value = a.value;
    let absent = false;
    if (!cmp) {
      reasons.push(...typeErrors(q, value));
      if (!citations.length && !reasons.length) reasons.push("an answer needs at least one verified citation");
    } else {
      // Outcomes the engine owns: nothing to compare against.
      absent = cmp.res.status !== "resolved" || a.compareSideAbsent === true;
      if (cmp.res.status === "ambiguous" && q.onAmbiguous) value = q.onAmbiguous;
      else if (absent && q.onMissing) value = q.onMissing;
      // compareOptional: the compared side may update the answer; when it is silent, the row's document answers alone.
      else if (absent && !q.compareOptional) return { ...base, outcome: "not_found", reasons: [], citations: [] };
      else if (value === q.onMissing && bySide.compared === 0) { absent = true; value = q.onMissing; }
      else if (value === q.onMissing) reasons.push(`answered "${q.onMissing}" while citing the compared document`);
      reasons.push(...typeErrors(q, value));
      if (!bySide.row) reasons.push("a comparison needs a verified citation from the row's own document");
      if (!absent && !bySide.compared) reasons.push("a comparison needs a verified citation from the compared document");
      if (cmp.pending && a.pendingValue != null) {
        reasons.push(...typeErrors(q, a.pendingValue).map((x) => `pendingValue: ${x}`));
        if (!bySide.pending) reasons.push("pendingValue given without a verified citation from the pending document");
      }
    }
    return { ...base, outcome: reasons.length ? "invalid" : "ok", reasons, citations, value, absent };
  };

  const attempts = [await attempt(tier0)];
  const first = attempts[0];
  // One retry per cell, on the frontier model, when the response was invalid or errored.
  // A small-tier "not found" is re-checked only when the question asks for it (recheckNotFound). Measured on
  // 417 re-checks across synthetic and real data: the larger model rarely found a real answer the small one
  // missed, and mostly stretched weak, unsupported answers out of genuinely absent information.
  const retry = first.outcome === "invalid" || first.outcome === "error" ||
    (tier0 === "small" && first.outcome === "not_found" && q.recheckNotFound === true);
  if (retry) {
    attempts.push(await attempt("frontier"));
  }
  const last = attempts[attempts.length - 1];
  const tokensUsed = attempts.reduce((n, a) => n + a.tokensUsed, 0);
  const log: AttemptLog[] = attempts.map(({ citations: _c, value: _v, absent: _a, ...rest }) => rest);
  // The reason describes the model that gave the final answer: a retry moves it to the frontier model.
  const routeReason = last.tier === tier0 ? route.reason
    : `the fast model's answer was rejected (${first.outcome === "error" ? "it failed" : "it could not be verified"}), so it was asked again`;
  const extra = { ...(cmp ? { resolution: cmp.res.text } : {}), routeReason };

  job.status = last.outcome === "error" ? "failed" : "done";
  if (last.outcome === "ok") {
    const cell: Cell = { value: wrap(q, last.value), status: "ok", citations: last.citations, tier: last.tier, tokensUsed, ...extra };
    if (cmp) {
      if (last.claimed?.note) cell.note = last.claimed.note;
      if (last.absent) cell.searchedScope = comparedScope;
      if (cmp.res.pending) {
        const pv = last.claimed?.pendingValue;
        cell.resolution += pv != null
          ? ` Against the newer version, the answer would be: ${String(pv)}.`
          : ` The newer version was not checked for this item.`;
      }
    }
    return { job, attempts: log, cell };
  }
  if (last.outcome === "not_found") {
    job.failureKind = "absent";
    return { job, attempts: log, cell: { value: null, status: "not_found", citations: [],
      searchedScope: [r.searchedScope, comparedScope].filter(Boolean).join(" For the comparison: "), tier: last.tier, tokensUsed, ...extra } };
  }
  job.failureKind = last.outcome === "error" ? "model"
    : last.reasons.some((x) => /quote|chunk|citation/.test(x)) ? "verification" : "model";
  return { job, attempts: log, cell: { value: null, status: "unverified", citations: [], tier: last.tier, tokensUsed, ...extra } };
}
