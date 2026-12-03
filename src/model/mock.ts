// Deterministic stand-in for a model, so tests and the eval harness run without an API key.
//
// It is a plain lexical heuristic. It knows nothing about this corpus or about any review:
// it scores sentences by overlap with the question's words and the row key, and returns the
// best sentence verbatim. It answers like a weak extractor, which is the point: everything
// downstream (validation, verification, escalation, not_found scope) runs for real.
//
// Faults let tests force each failure path the engine has to handle.
import type { MetadataFields } from "../../schema/types.ts";
import type { MetadataRequest, MetadataResult, ModelAnswer, ModelClient, ModelRequest, ModelResult, PromptChunk, Tier } from "./types.ts";

export type Fault = "fabricate" | "wrong-chunk" | "not-found" | "bad-type" | "bad-choice" | "no-citation" | "error";
export type Faults = Record<string, Partial<Record<Tier, Fault>>>; // key: questionId or "*"

const STOP = new Set(("a an and are as at be by for from given has have in is it of on or that the this " +
  "to was what which who whom with did does do we our this these those every each named any all").split(" "));
const ABBREV = /(?:\bPh|\bNo|\be\.g|\bi\.e|\bDr|\bMr|\bMs|\bFig|\bvs|\bapprox)\.$/;

export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const flat = block.replace(/\s*\n\s*/g, " ").trim();
    let start = 0;
    for (const m of flat.matchAll(/[.;:]\s+(?=[A-Z0-9“"(•])/g)) {
      const end = m.index! + 1;
      if (ABBREV.test(flat.slice(start, end))) continue;
      out.push(flat.slice(start, end).trim());
      start = m.index! + m[0].length;
    }
    if (start < flat.length) out.push(flat.slice(start).trim());
  }
  return out.filter(Boolean);
}

const words = (s: string) => (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2 && !STOP.has(w));
const stem = (w: string) => w.replace(/(ies|es|s)$/, "");

function tokens(req: ModelRequest): number {
  const chars = req.chunks.reduce((n, c) => n + c.text.length + c.id.length + 30, 0) + req.question.ask.length + 600;
  return Math.ceil(chars / 4) + 120; // deterministic: ~4 chars per token in, fixed output
}

function bestSentence(req: ModelRequest): { chunk: PromptChunk; quote: string } | null {
  const ask = new Set(words(req.question.ask).map(stem));
  const key = req.row?.key.toLowerCase();
  let best: { chunk: PromptChunk; quote: string; score: number } | null = null;
  for (const chunk of req.chunks) {
    for (const s of sentences(chunk.text)) {
      const low = s.toLowerCase();
      if (key && !low.includes(key)) continue;
      const hits = new Set(words(s).map(stem).filter((w) => ask.has(w))).size;
      if (hits === 0) continue;
      const score = hits * 10 - s.length / 200; // prefer more overlap, then shorter
      if (!best || score > best.score) best = { chunk, quote: s, score };
    }
  }
  return best;
}

// Lists: rows of a table. A table row comes out of the parser as a block of 3+ short lines;
// its first line names the item. Header rows (which repeat the question's own words) are skipped.
function tableItems(req: ModelRequest): { chunk: PromptChunk; item: string }[] {
  const ask = new Set(words(req.question.ask).map(stem));
  const out: { chunk: PromptChunk; item: string }[] = [];
  const seen = new Set<string>();
  for (const chunk of req.chunks) {
    for (const block of chunk.text.split(/\n\s*\n/)) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length < 3) continue;
      const first = lines[0];
      if (first.length > 60 || /[.:]$/.test(first) || /^[•\-\d]/.test(first)) continue;
      if (words(first).some((w) => ask.has(stem(w)))) continue;
      if (!seen.has(first.toLowerCase())) { seen.add(first.toLowerCase()); out.push({ chunk, item: first }); }
    }
  }
  return out;
}

// Comparisons: take the row document's best sentence for the item, and the compared document's
// table row that starts with the item. Same text after normalising -> first choice, else second.
// A real model decides from meaning; this only exists to drive the pipeline deterministically.
function rowBlock(chunks: PromptChunk[], key: string): { chunk: PromptChunk; quote: string; lines: string[] } | null {
  for (const chunk of chunks) {
    for (const block of chunk.text.split(/\n\s*\n/)) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines[0]?.toLowerCase() === key.toLowerCase()) return { chunk, quote: block.trim(), lines };
    }
  }
  return null;
}
const flat = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();

function compare(req: ModelRequest): ModelAnswer {
  const q = req.question;
  const key = req.row?.key ?? "";
  const side = (s: string) => req.chunks.filter((c) => c.side === s);
  const filing = bestSentence({ ...req, chunks: side("row") });
  if (!filing) return { found: false, value: null, citations: [] };
  const filingGrade = flat(filing.quote.split(/ is /i).slice(1).join(" is ") || filing.quote);
  const cite = (x: { chunk: PromptChunk; quote: string }) => ({ chunkId: x.chunk.id, quote: x.quote });
  // First choice when the compared row states the same text and adds nothing after it; second otherwise.
  const judge = (b: { lines: string[] }) => {
    const other = flat(b.lines.slice(1).join(" "));
    if (!other.startsWith(filingGrade)) return q.choices![1];
    return /^\.?\s*;/.test(other.slice(filingGrade.length)) ? q.choices![1] : q.choices![0];
  };
  const cmp = rowBlock(side("compared"), key);
  if (!cmp) {
    return { found: true, value: q.onMissing ?? q.choices![0], citations: [cite(filing)], compareSideAbsent: true,
      note: `The row's document names ${key}; the compared document does not mention it.`, pendingValue: null };
  }
  const pend = rowBlock(side("pending"), key);
  return {
    found: true, value: judge(cmp), compareSideAbsent: false,
    citations: [cite(filing), cite(cmp), ...(pend ? [cite(pend)] : [])],
    note: `Row document: "${filingGrade}". Compared document: "${flat(cmp.lines.slice(1, -1).join(" "))}".`,
    pendingValue: pend ? judge(pend) : null,
  };
}

function honest(req: ModelRequest): ModelAnswer {
  const q = req.question;
  if (req.compare) return compare(req);
  if (q.answer === "list" && !req.row) {
    const items = tableItems(req);
    if (items.length) {
      return { found: true, value: items.map((i) => i.item),
        citations: items.map((i) => ({ chunkId: i.chunk.id, quote: i.item })) };
    }
  }
  const b = bestSentence(req);
  if (!b) return { found: false, value: null, citations: [] };
  const value = q.answer === "list" ? [b.quote]
    : q.answer === "choice" ? q.choices![0]
    : q.answer === "date" ? (b.quote.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? b.quote)
    : q.answer === "table" ? { columns: ["text"], rows: [[b.quote]] }
    : b.quote;
  return { found: true, value, citations: [{ chunkId: b.chunk.id, quote: b.quote }] };
}

export class MockModel implements ModelClient {
  readonly name = "mock";
  readonly calls: ModelRequest[] = [];
  private faults: Faults;
  constructor(faults: Faults = {}) { this.faults = faults; }

  async answer(req: ModelRequest): Promise<ModelResult> {
    this.calls.push(req);
    const model = `mock-${req.tier}`;
    const fault = (this.faults[req.question.id] ?? this.faults["*"] ?? {})[req.tier];
    const tokensUsed = tokens(req);
    if (fault === "error") return { answer: null, tokensUsed: 0, model, error: "mock: injected API error" };
    const a = honest(req);
    switch (fault) {
      case "fabricate": // a fluent sentence that is in no chunk
        return { answer: { found: true, value: "Grade conforms to supplier specification",
          citations: [{ chunkId: req.chunks[0]?.id ?? "none", quote: "The grade conforms to the supplier's in-house specification." }] }, tokensUsed, model };
      case "wrong-chunk": { // the right words, attributed to a chunk that does not contain them
        const other = req.chunks.find((c) => !a.citations.some((ci) => ci.chunkId === c.id) &&
          !a.citations.some((ci) => c.text.toLowerCase().includes(ci.quote.toLowerCase())));
        return { answer: { ...a, citations: a.citations.map((c) => ({ ...c, chunkId: other?.id ?? "missing-chunk" })) },
          tokensUsed, model };
      }
      case "not-found": return { answer: { found: false, value: null, citations: [] }, tokensUsed, model };
      case "bad-type": return { answer: { ...a, value: { unexpected: true } }, tokensUsed, model };
      case "bad-choice": return { answer: { ...a, value: "probably fine" }, tokensUsed, model };
      case "no-citation": return { answer: { ...a, citations: [] }, tokensUsed, model };
      default: return { answer: a, tokensUsed, model };
    }
  }

  // Pattern matching only: document-type keywords, ID patterns, dates, and known product names.
  async proposeMetadata(req: MetadataRequest): Promise<MetadataResult> {
    const t = req.text;
    const has = (re: RegExp) => re.test(t);
    const docType =
      has(/Protocol Amendment/i) ? "amendment" :
      has(/Deviation Report/i) ? "deviation" :
      has(/stability report/i) ? "study-report" :
      has(/stability protocol/i) ? "protocol" :
      has(/3\.2\.P\.4\.1/) ? "spec" :
      has(/3\.2\.P\.4\b/) ? "ectd-module-3" :
      has(/Certificate of Analysis/i) ? "certificate-of-analysis" :
      has(/It is approved|is approved, effective/i) ? "approval-letter" :
      has(/Information Request|Complete Response|List of Questions|Notice|Request for Supplementary|Advice Letter|Post-Authorisation/i) ? "ha-letter" :
      has(/Response to|Re:/i) ? "submission" : "unknown";
    const prod = req.products.find((p) => t.includes(p.name)) ?? req.products.find((p) => new RegExp(`\\b${p.code}\\b`).test(t));
    const app = t.match(/\b(NDA \d{6}|EMEA\/H\/C\/\d{6}|HC Submission \d{6})\b/)?.[1] ?? null;
    const market = app?.startsWith("NDA") ? "United States" : app?.startsWith("EMEA") ? "European Union" : app?.startsWith("HC") ? "Canada"
      : /Health Canada/.test(t) ? "Canada" : /European Medicines Agency|EMA\b/.test(t) ? "European Union" : /Food and Drug Administration|FDA\b/.test(t) ? "United States" : null;
    const fields: MetadataFields = {
      docType, title: (t.split("\n").find((l) => l.trim().length > 12) ?? req.filename).trim().slice(0, 120),
      docVersion: t.match(/version (\d+\.\d+)/i)?.[1] ?? "1.0",
      product: prod?.name ?? null, productCode: prod?.code ?? null, applicationNumber: app, market,
      section: t.match(/\b(3\.2\.P\.\d(?:\.\d)?)\b/)?.[1] ?? null,
      sequence: t.match(/eCTD sequence\s+(\d{4})/i)?.[1] ?? null,
      submissionDate: t.match(/\b(20\d\d-\d\d-\d\d)\b/)?.[1] ?? null,
      approvalStatus: null,
      protocolNo: t.match(/\b(STP-[A-Z]{3}-\d{3})\b/)?.[1] ?? null,
      studyNo: t.match(/\b(STB-\d{2}-\d{3})\b/)?.[1] ?? null,
    };
    return { fields, tokensUsed: Math.ceil(t.length / 4) + 200, model: "mock-small" };
  }
}
