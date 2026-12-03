// Local server: JSON API + the built UI. Binds to 127.0.0.1 only.
// npm run build && npm start   ->  http://127.0.0.1:5180
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, normalize as normPath } from "node:path";
import { promisify } from "node:util";
import type { DocSelector, DocumentMeta, MetadataFields, Review, ReviewInstance, Template } from "../schema/types.ts";
import { INSTANCES, TEMPLATES, documentsForLaunch, instance, loadInstances, loadTemplates, saveInstance, saveTemplate, slug, toReview } from "./catalog.ts";
import { FILTERABLE, Index } from "./db.ts";
import { runReview, type RunResult } from "./engine/run.ts";
import { Store } from "./engine/store.ts";
import { AnthropicModel } from "./model/anthropic.ts";
import { MockModel } from "./model/mock.ts";
import { reconcileBatch, settleProduct } from "./model/metadata.ts";
import type { KnownProduct, ModelClient } from "./model/types.ts";
import { resolveRelated } from "./resolve.ts";
import { resolveDocuments } from "./selectors.ts";
import { summarize } from "./summary.ts";

const PORT = Number(process.env.PORT ?? 5180);
const RUNS = "data/runs";
const DIST = "dist";
const UPLOADS = "corpus/uploads";
const REGISTRY = `${UPLOADS}/uploads.json`;
let index = new Index();
const store = new Store();
const live = new Map<string, { reviewId: string; done: number; total: number; phase: string; error?: string; runId?: string }>();
for (const r of store.unfinished()) console.log(`unfinished run ${r.runId} (${r.reviewId}); resume with: npm run run-question -- --resume ${r.runId}`);

const today = () => new Date().toLocaleDateString("sv-SE"); // local calendar date, YYYY-MM-DD
const hasKey = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const send = (res: ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = (req: IncomingMessage): Promise<Buffer> => new Promise((ok, fail) => {
  const parts: Buffer[] = []; let n = 0;
  req.on("data", (b: Buffer) => { n += b.length; if (n > 50 * 1024 * 1024) { fail(new Error("upload too large")); req.destroy(); } else parts.push(b); });
  req.on("end", () => ok(Buffer.concat(parts))); req.on("error", fail);
});
const json = async (req: IncomingMessage) => JSON.parse((await readBody(req)).toString("utf8") || "{}");

function runFiles(): RunResult[] {
  if (!existsSync(RUNS)) return [];
  return readdirSync(RUNS).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(RUNS, f), "utf8")) as RunResult)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
const runSummary = (r: RunResult) => ({ runId: r.runId, reviewId: r.reviewId, model: r.model, startedAt: r.startedAt,
  rows: r.rows.length, scope: r.scope, routing: r.routing });

function modelFor(name: string | undefined): ModelClient {
  if (name === "anthropic") {
    if (!hasKey()) throw new Error("No ANTHROPIC_API_KEY set for the server process");
    return new AnthropicModel();
  }
  return new MockModel();
}

function knownProducts(): KnownProduct[] {
  const m = new Map<string, KnownProduct>();
  for (const d of index.docs()) {
    if (!d.productCode || !d.product) continue;
    const p = m.get(d.productCode) ?? { code: d.productCode, name: d.product, applications: [], markets: [] };
    if (d.applicationNumber && !p.applications.includes(d.applicationNumber)) p.applications.push(d.applicationNumber);
    if (d.market && !p.markets.includes(d.market)) p.markets.push(d.market);
    m.set(d.productCode, p);
  }
  return [...m.values()];
}

// ── uploads: stage the bytes, parse once, propose metadata, then a person confirms it ──
type RegEntry = Partial<MetadataFields> & { docId: string; path: string; status: string; referencesSequences: string[]; filename?: string;
  ocrChecked?: boolean; ocrPages?: boolean; ocrError?: string };
const registry = (): { files: RegEntry[] } => (existsSync(REGISTRY) ? JSON.parse(readFileSync(REGISTRY, "utf8")) : { files: [] });
const saveRegistry = (r: { files: RegEntry[] }) => { mkdirSync(UPLOADS, { recursive: true }); writeFileSync(REGISTRY, JSON.stringify(r, null, 2)); };

/** Give every newly staged upload that is a scan an OCR text layer (Apple Vision) before it is parsed, so scanned
 *  PDFs are read instead of parsing to empty pages. Runs once per file; pages that already have text are untouched.
 *  If OCR is unavailable (no macOS Vision / swiftc), the file is parsed as it is and the failure is kept on the entry. */
async function ocrStaged(): Promise<void> {
  const reg = registry();
  const todo = reg.files.filter((f) => f.status === "uploaded" && !f.ocrChecked && !index.doc(f.docId));
  if (!todo.length) return;
  for (const f of todo) {
    const src = join("corpus", f.path), tmp = `${src}.ocr.tmp`;
    try {
      await promisify(execFile)(".venv/bin/python", ["-I", "scripts/ocr/ocr_pdf.py", src, tmp], { timeout: 900_000 });
      f.ocrPages = false;            // exit 0: no scanned pages
    } catch (e) {
      const code = (e as { code?: number }).code;
      if (code === 10 && existsSync(tmp)) { renameSync(tmp, src); f.ocrPages = true; }
      else { f.ocrError = String((e as { stderr?: string }).stderr ?? (e as Error).message).slice(-500); console.error(`OCR failed for ${f.docId}: ${f.ocrError}`); }
    } finally {
      if (existsSync(tmp)) rmSync(tmp);
    }
    f.ocrChecked = true;
  }
  saveRegistry(reg);
}

async function reparse(): Promise<void> {
  await ocrStaged();
  try {
    // Incremental: parses only new files and updates confirmed metadata in place (full rebuild: run the script
    // without --incremental, e.g. after a parser change).
    await promisify(execFile)(".venv/bin/python", ["-I", "scripts/parse_corpus.py", "--incremental"], { timeout: 600_000 });
  } catch (e) {
    // Non-zero exit also happens when one file fails to parse; that is reported per file. Only a broken index is fatal.
    const out = (e as { stdout?: string }).stdout ?? "";
    if (!/invariants: OK/.test(out)) { index = new Index(); throw new Error("parse failed: " + out.slice(-1500)); }
  }
  index = new Index();
}

/** First pages plus the last page: letters often carry their date and signature only at the end. */
function firstPagesText(d: DocumentMeta, pages = 2): string {
  const all = index.pages(d.docId, d.docVersion);
  if (!all.length) return "";
  const text = (index.db.prepare("SELECT text FROM doc_text WHERE docId = ? AND docVersion = ?").get(d.docId, d.docVersion) as { text: string }).text;
  const head = text.slice(0, all[Math.min(pages, all.length) - 1].charEnd).slice(0, 12000);
  const last = all[all.length - 1];
  return all.length > pages ? `${head}\n\n[... last page ...]\n${text.slice(last.charStart, last.charEnd).slice(0, 4000)}` : head;
}

const FIELDS: (keyof MetadataFields)[] = ["docType", "title", "docVersion", "product", "productCode", "applicationNumber", "market",
  "section", "sequence", "submissionDate", "approvalStatus", "protocolNo", "studyNo"];
const pick = (d: object): MetadataFields =>
  Object.fromEntries(FIELDS.map((k) => [k, (d as Record<string, unknown>)[k] ?? null])) as MetadataFields;

// ── preflight: what a launch will run on, and what it will look up ──
function preflight(t: Template, documents: DocSelector) {
  const review: Review = { id: "preflight", name: t.name, documents, splitBy: t.splitBy, questions: t.questions };
  const scope = resolveDocuments(review.documents, index);
  const required = t.inputs?.requires ?? [];
  const units = scope.units.map((u) => ({
    unitId: u.unitId,
    docs: u.docs.map((d) => ({ docId: d.docId, docType: d.docType, title: d.title })),
    missing: required.filter((f) => (u.docs[0] as unknown as Record<string, unknown>)[f] == null),
    lookups: t.questions.filter((q) => q.compareTo?.from === "related").map((q) => {
      const r = resolveRelated(index, q.compareTo as Extract<DocSelector, { from: "related" }>, u.docs[0]);
      return { questionId: q.id, question: q.name, status: r.status, docs: r.docs.map((d) => `${d.docId} v${d.docVersion}`),
        pending: r.pending?.docs.map((d) => `${d.docId} v${d.docVersion}`) ?? [], text: r.text };
    }),
  }));
  const perRow = t.questions.filter((q) => q.id !== t.splitBy);
  return { note: scope.note, units, questionsPerRow: perRow.length, frontierPerRow: perRow.filter((q) => q.compareTo || q.stakes === "high").length, stakesPerRow: perRow.filter((q) => q.stakes === "high").length,
    splitsRows: !!t.splitBy };
}

function csv(review: Review, run: RunResult): string {
  const qs = review.questions.filter((q) => q.id !== review.splitBy);
  const split = review.questions.find((q) => q.id === review.splitBy);
  const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ["Document", ...(split ? [split.name] : []), ...qs.flatMap((q) => [q.name, `${q.name} (status)`, `${q.name} (evidence)`])];
  const lines = [head.map(esc).join(",")];
  for (const row of run.rows) {
    const cells = qs.flatMap((q) => {
      const c = run.cells[q.perDocument && split ? row.unitId : row.rowId]?.[q.id];
      if (!c) return ["", row.blocked ? `blocked: ${row.blocked}` : "not run", ""];
      const v = c.status !== "ok" ? "" : q.answer === "choice" ? (c.value as { choice: string }).choice
        : q.answer === "list" ? (c.value as { items: string[] }).items.join("; ")
        : q.answer === "table" ? (c.value as { rows: string[][] }).rows.map((r) => r.join(" · ")).join(" | ")
        : Object.values(c.value as Record<string, string>)[0];
      const ev = c.citations.map((x) => `${x.docId} v${x.docVersion} p.${x.page}: "${x.quote.replace(/\s+/g, " ")}"`).join(" || ")
        || c.searchedScope || "";
      return [v, c.status, ev];
    });
    lines.push([row.unitId, ...(split ? [row.key ?? ""] : []), ...cells].map(esc).join(","));
  }
  return "﻿" + lines.join("\r\n"); // BOM so Excel reads UTF-8
}

function startRun(review: Review, model: ModelClient, maxCostUSD?: number): string {
  const jobId = `job-${Date.now()}-${randomBytes(3).toString("hex")}`;
  live.set(jobId, { reviewId: review.id, done: 0, total: 0, phase: "reading documents" });
  runReview({ review, index, model, store, maxCostUSD, onProgress: (done, total, phase) => {
      const j = live.get(jobId)!;
      if (j.phase !== "failed" && j.phase !== "done") Object.assign(j, { done, total, phase }); // never undo an ending
    } })
    .then((run) => {
      mkdirSync(RUNS, { recursive: true });
      writeFileSync(join(RUNS, `${run.runId}.json`), JSON.stringify(run, null, 2));
      Object.assign(live.get(jobId)!, { phase: "done", runId: run.runId });
    })
    .catch((e) => Object.assign(live.get(jobId)!, { phase: "failed", error: String(e?.message ?? e) }));
  return jobId;
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
  const p = url.pathname;
  const m = (re: RegExp) => p.match(re);
  let g: RegExpMatchArray | null;

  if (req.method === "GET" && p === "/api/meta") {
    return send(res, 200, { models: hasKey() ? ["anthropic"] : ["mock"], filterable: FILTERABLE, today: today(),
      docTypes: (index.db.prepare("SELECT DISTINCT docType FROM documents ORDER BY 1").all() as { docType: string }[]).map((r) => r.docType),
      products: knownProducts(),
      markets: (index.db.prepare("SELECT DISTINCT market FROM documents WHERE market IS NOT NULL ORDER BY 1").all() as { market: string }[]).map((r) => r.market) });
  }

  // ── templates ──
  if (req.method === "GET" && p === "/api/templates") return send(res, 200, loadTemplates());
  if (req.method === "GET" && (g = m(/^\/api\/templates\/([^/]+)$/))) {
    const t = loadTemplates().find((x) => x.id === g![1]);
    return t ? send(res, 200, t) : send(res, 404, { error: "no such template" });
  }
  if (req.method === "POST" && p === "/api/templates") {
    const t = (await json(req)) as Template;
    t.id = t.id || slug(t.name ?? "");
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(t.id)) return send(res, 400, { errors: ["id must be 2-63 characters: lowercase letters, digits, hyphens"] });
    const prev = loadTemplates().find((x) => x.id === t.id);
    if (prev?.builtIn) return send(res, 400, { errors: ["Built-in templates can't be changed here. Duplicate it under a new name instead."] });
    delete t.builtIn;
    t.version = prev ? (JSON.stringify({ ...prev, version: 0 }) === JSON.stringify({ ...t, version: 0 }) ? prev.version : prev.version + 1) : 1;
    const errors = saveTemplate(t);
    return errors.length ? send(res, 400, { errors }) : send(res, 200, { ok: true, id: t.id, version: t.version });
  }

  // ── reviews (launched instances) ──
  if (req.method === "GET" && p === "/api/reviews") {
    const runs = runFiles();
    return send(res, 200, loadInstances().map((i) => {
      const last = runs.find((r) => r.reviewId === i.id);
      return { instance: i, lastRun: last ? runSummary(last) : null, summary: last ? summarize(toReview(i), last, today()) : null,
        running: [...live.values()].some((j) => j.reviewId === i.id && j.phase !== "done" && j.phase !== "failed") };
    }));
  }
  if (req.method === "POST" && p === "/api/reviews") {
    const body = (await json(req)) as { templateId: string; name: string; documents: DocSelector; uploaded?: string[]; model?: string; maxCostUSD?: number };
    const t = loadTemplates().find((x) => x.id === body.templateId);
    if (!t) return send(res, 400, { errors: [`no template ${body.templateId}`] });
    let model: ModelClient;
    try { model = modelFor(body.model); } catch (e) { return send(res, 400, { errors: [(e as Error).message] }); }
    const inst: ReviewInstance = { id: `${slug(body.name || t.name).slice(0, 40)}-${randomBytes(3).toString("hex")}`,
      name: body.name || `${t.name}, ${today()}`, templateId: t.id, templateVersion: t.version, template: t,
      documents: body.documents, uploaded: body.uploaded ?? [], createdAt: new Date().toISOString() };
    const errors = saveInstance(inst);
    if (errors.length) return send(res, 400, { errors });
    return send(res, 200, { id: inst.id, jobId: startRun(toReview(inst), model, body.maxCostUSD) });
  }
  if (req.method === "DELETE" && (g = m(/^\/api\/templates\/([^/]+)$/))) {
    // Only your own templates. Reviews keep a frozen copy, so none changes. The file goes to data/trash/templates/.
    const id = g[1];
    const t = /^[a-z0-9][a-z0-9-]*$/.test(id) ? loadTemplates().find((x) => x.id === id) : undefined;
    const file = join(TEMPLATES, `${id}.json`);
    if (!t || !existsSync(file)) return send(res, 404, { error: "no such template" });
    if (t.builtIn) return send(res, 400, { error: "Built-in templates cannot be deleted." });
    const trash = join("data", "trash", "templates");
    mkdirSync(trash, { recursive: true });
    const to = join(trash, `${id}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    renameSync(file, to);
    return send(res, 200, { ok: true, trash: to });
  }
  if (req.method === "DELETE" && (g = m(/^\/api\/reviews\/([^/]+)$/))) {
    // Deleting moves the review and its runs into data/trash/<id>-<time>/ so a mistake can be undone by hand.
    // Documents stay in the library; other reviews may use them.
    const id = g[1];
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || !instance(id)) return send(res, 404, { error: "no such review" });
    if ([...live.values()].some((j) => j.reviewId === id && j.phase !== "done" && j.phase !== "failed"))
      return send(res, 409, { error: "This review is still running. Wait for it to finish before deleting it." });
    const trash = join("data", "trash", `${id}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    mkdirSync(join(trash, "runs"), { recursive: true });
    renameSync(join(INSTANCES, `${id}.json`), join(trash, `${id}.json`));
    const runs = runFiles().filter((r) => r.reviewId === id);
    for (const r of runs) renameSync(join(RUNS, `${r.runId}.json`), join(trash, "runs", `${r.runId}.json`));
    store.deleteReview(id);
    return send(res, 200, { ok: true, runs: runs.length, trash });
  }
  if (req.method === "GET" && (g = m(/^\/api\/reviews\/([^/]+)$/))) {
    const i = instance(g[1]);
    return i ? send(res, 200, { review: toReview(i), instance: i }) : send(res, 404, { error: "no such review" });
  }
  if (req.method === "GET" && (g = m(/^\/api\/reviews\/([^/]+)\/runs$/))) {
    return send(res, 200, runFiles().filter((r) => r.reviewId === g![1]).map(runSummary));
  }
  if (req.method === "POST" && (g = m(/^\/api\/reviews\/([^/]+)\/runs$/))) {
    const i = instance(g[1]);
    if (!i) return send(res, 404, { error: "no such review" });
    let model: ModelClient;
    try { model = modelFor((await json(req)).model); } catch (e) { return send(res, 400, { error: (e as Error).message }); }
    return send(res, 202, { jobId: startRun(toReview(i), model) });
  }
  if (req.method === "GET" && (g = m(/^\/api\/reviews\/([^/]+)\/export\.csv$/))) {
    const i = instance(g[1]);
    const runId = url.searchParams.get("runId");
    const run = runFiles().find((r) => r.reviewId === g![1] && (!runId || r.runId === runId));
    if (!i || !run) return send(res, 404, { error: "no such review or run" });
    res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${i.id}.csv"` });
    return res.end(csv(toReview(i), run));
  }
  if (req.method === "GET" && (g = m(/^\/api\/jobs\/([^/]+)$/))) {
    const j = live.get(g[1]);
    return j ? send(res, 200, j) : send(res, 404, { error: "no such job" });
  }
  if (req.method === "GET" && (g = m(/^\/api\/runs\/([^/]+)$/))) {
    const f = join(RUNS, `${g[1].replace(/[^a-z0-9-]/gi, "")}.json`);
    return existsSync(f) ? send(res, 200, JSON.parse(readFileSync(f, "utf8"))) : send(res, 404, { error: "no such run" });
  }
  if (req.method === "POST" && p === "/api/preflight") {
    const body = (await json(req)) as { templateId: string; picked?: string[] };
    const t = loadTemplates().find((x) => x.id === body.templateId);
    if (!t) return send(res, 400, { error: "no such template" });
    const docs = (body.picked ?? []).map((id) => index.doc(id)).filter((d): d is DocumentMeta => !!d);
    const documents = documentsForLaunch(t, docs);
    try { return send(res, 200, { documents, ...preflight(t, documents) }); }
    catch (e) { return send(res, 400, { error: (e as Error).message }); }
  }

  // ── documents ──
  if (req.method === "GET" && p === "/api/docs") {
    const filters: Record<string, string> = {};
    for (const [k, v] of url.searchParams) if (v) filters[k] = v;
    try { return send(res, 200, index.docs(filters)); } catch (e) { return send(res, 400, { error: (e as Error).message }); }
  }
  if (req.method === "GET" && p === "/api/source") {
    const docId = url.searchParams.get("docId")!, ver = url.searchParams.get("docVersion")!;
    const page = Number(url.searchParams.get("page"));
    const doc = index.doc(docId, ver);
    if (!doc) return send(res, 404, { error: "no such document" });
    const pg = index.pages(docId, ver).find((x) => x.page === page);
    if (!pg) return send(res, 404, { error: "no such page" });
    const text = (index.db.prepare("SELECT substr(text, ?, ?) AS t FROM doc_text WHERE docId = ? AND docVersion = ?")
      .get(pg.charStart + 1, pg.charEnd - pg.charStart, docId, ver) as { t: string }).t;
    return send(res, 200, { doc, page: pg, text });
  }

  // ── uploads ──
  if (req.method === "POST" && p === "/api/uploads") {
    // 1. Stage the bytes. Same bytes already in the library -> that document; nothing new is stored.
    const name = (url.searchParams.get("filename") ?? "upload.pdf").replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 120);
    // Refuse an oversized file with a message before reading it (readBody would drop the connection at 50 MB).
    if (Number(req.headers["content-length"] ?? 0) > 50 * 1024 * 1024) {
      res.setHeader("connection", "close");
      return send(res, 413, { error: `${name} is larger than the 50 MB upload limit` });
    }
    const buf = await readBody(req);
    if (buf.subarray(0, 5).toString() !== "%PDF-") return send(res, 400, { error: `${name} is not a PDF` });
    const hash = createHash("sha256").update(buf).digest("hex");
    const existing = index.db.prepare("SELECT docId FROM documents WHERE contentHash = ?").get(hash) as { docId: string } | undefined;
    if (existing) return send(res, 200, { docId: existing.docId, filename: name, duplicateOf: existing.docId });
    const reg = registry();
    // Same bytes already staged but not yet parsed (e.g. dropped twice): reuse that entry.
    const staged = reg.files.find((f) => (f as { contentHash?: string }).contentHash === hash);
    if (staged) return send(res, 200, { docId: staged.docId, filename: name, duplicateOf: staged.docId });
    const base = "UP-" + name.replace(/\.pdf$/i, "").replace(/[^A-Za-z0-9-]/g, "-").toUpperCase().slice(0, 50);
    let docId = base;
    for (let k = 2; reg.files.some((f) => f.docId === docId) || index.doc(docId); k++) docId = `${base}-${k}`;
    mkdirSync(UPLOADS, { recursive: true });
    const rel = `uploads/${docId}.pdf`;
    writeFileSync(join("corpus", rel), buf);
    reg.files.push({ docId, docVersion: "1.0", title: name, docType: "unknown", path: rel, status: "uploaded", referencesSequences: [], filename: name, contentHash: hash } as RegEntry);
    saveRegistry(reg);
    return send(res, 200, { docId, filename: name });
  }
  if (req.method === "POST" && p === "/api/uploads/process") {
    // 2. Parse every staged file in one pass, then propose metadata for each from its first pages.
    const body = (await json(req)) as { docIds: string[]; model?: string };
    let model: ModelClient;
    try { model = modelFor(body.model); } catch (e) { return send(res, 400, { error: (e as Error).message }); }
    const reg = registry();
    if (body.docIds.some((id) => reg.files.some((f) => f.docId === id) && !index.doc(id))) await reparse();
    const products = knownProducts();
    const docTypes = [...new Set([...(index.db.prepare("SELECT DISTINCT docType FROM documents").all() as { docType: string }[]).map((r) => r.docType),
      ...loadTemplates().flatMap((t) => t.inputs?.accepts ?? [])])].filter((t) => t !== "unknown" && t !== "external").sort();
    const out = await Promise.all(body.docIds.map(async (docId) => {
      const d = index.doc(docId);
      const entry = reg.files.find((f) => f.docId === docId);
      if (!d) {
        const failure = index.db.prepare("SELECT error FROM parse_failures WHERE docId = ?").get(docId) as { error: string } | undefined;
        return { docId, filename: entry?.filename ?? docId, error: `could not be read: ${failure?.error ?? "unknown error"}` };
      }
      if (!entry || entry.status === "confirmed") {
        return { docId, filename: entry?.filename ?? d.title, fields: pick(d), proposedBy: "library", ocr: d.ocr, pageCount: d.pageCount };
      }
      const r = await model.proposeMetadata({ filename: entry.filename ?? d.title, text: firstPagesText(d), docTypes, products });
      const fields = { ...pick(d), ...(r.fields ?? {}) };
      const { isNew, ...prod } = settleProduct(fields, products);
      return { docId, filename: entry.filename ?? d.title, fields: { ...fields, ...prod }, newProduct: isNew, proposedBy: r.model,
        error: r.error, ocr: d.ocr, pageCount: d.pageCount, tokensUsed: r.tokensUsed };
    }));
    // Same product under two names across one upload (report "ribociclib succinate", SmPC "Kisqali"): merge them.
    const batch = out.map((o) => ({ o, docType: (o.fields as Partial<MetadataFields> | undefined)?.docType, product: (o.fields as Partial<MetadataFields> | undefined)?.product,
      productCode: (o.fields as Partial<MetadataFields> | undefined)?.productCode, isNew: !!(o as { newProduct?: boolean }).newProduct,
      text: (() => { const d = index.doc(o.docId); return d ? firstPagesText(d, 3) : ""; })() }));
    for (const b of reconcileBatch(batch)) if (b.o.fields && b.productCode) Object.assign(b.o.fields, { productCode: b.productCode, product: b.product });
    // A document that does not state its market (e.g. a one-page SmPC excerpt) takes it from another document of the
    // same product in this upload, else from the product's only known market. Comparisons match on product AND
    // market, so a missing market would quietly leave "nothing to compare".
    for (const o of out) {
      const f = o.fields as Partial<MetadataFields> | undefined;
      if (!f?.productCode || f.market || o.proposedBy === "library") continue;
      const sib = out.find((x) => x !== o && (x.fields as Partial<MetadataFields> | undefined)?.productCode === f.productCode && (x.fields as Partial<MetadataFields>).market);
      const kp = products.find((x) => x.code === f.productCode);
      f.market = (sib?.fields as Partial<MetadataFields> | undefined)?.market ?? (kp?.markets.length === 1 ? kp.markets[0] : null);
    }
    return send(res, 200, out);
  }
  if (req.method === "POST" && p === "/api/uploads/confirm") {
    // 3. A person confirmed (or corrected) the metadata. Record it and re-index once.
    const body = (await json(req)) as { items: { docId: string; fields: MetadataFields }[] };
    const reg = registry();
    let changed = false;
    for (const it of body.items) {
      const e = reg.files.find((f) => f.docId === it.docId);
      if (!e) continue; // a library document: its metadata is not changed from here
      Object.assign(e, pick(it.fields), { status: "confirmed" });
      changed = true;
    }
    if (changed) { saveRegistry(reg); await reparse(); }
    return send(res, 200, body.items.map((it) => index.doc(it.docId)).filter(Boolean));
  }
  send(res, 404, { error: "not found" });
}

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".eot": "application/vnd.ms-fontobject" };

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    const rel = normPath(url.pathname).replace(/^(\.\.[/\\])+/, "");
    let f = join(DIST, rel);
    if (!existsSync(f) || rel === "/") f = join(DIST, "index.html");
    if (!existsSync(f)) { res.writeHead(500); return res.end("UI not built: run npm run build"); }
    res.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream" });
    res.end(readFileSync(f));
  } catch (e) {
    send(res, 500, { error: String((e as Error).message) });
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`ra-review on http://127.0.0.1:${PORT}`);
  if (!hasKey()) console.log([
    "",
    "No ANTHROPIC_API_KEY found, so new reviews run the offline test model (crude answers, no cost).",
    "The shipped reviews and their evidence can be browsed as they are.",
    "To run Claude: cp .env.example .env, set ANTHROPIC_API_KEY in it, and restart npm start",
    "(or: export ANTHROPIC_API_KEY=... before npm start).",
  ].join("\n"));
});
