import type { DocSelector, DocumentMeta, MetadataFields, PageRecord, Review, ReviewInstance, Template } from "../schema/types.ts";
import type { RunResult } from "../src/engine/run.ts";
import type { KnownProduct } from "../src/model/types.ts";
import type { Summary } from "../src/summary.ts";

export type RunSummary = Pick<RunResult, "runId" | "reviewId" | "model" | "startedAt" | "scope" | "routing"> & { rows: number };
export type Meta = { models: string[]; filterable: string[]; today: string; docTypes: string[]; products: KnownProduct[]; markets: string[] };
export type Job = { reviewId: string; done: number; total: number; phase: string; error?: string; runId?: string };
export type ReviewItem = { instance: ReviewInstance; lastRun: RunSummary | null; summary: Summary | null; running: boolean };
export type Proposal = { docId: string; filename: string; fields?: MetadataFields; proposedBy?: string; error?: string;
  ocr?: boolean; pageCount?: number };
export type Lookup = { questionId: string; question: string; status: "resolved" | "missing" | "ambiguous"; docs: string[]; pending: string[]; text: string };
export type Preflight = { documents: DocSelector; note: string; questionsPerRow: number; frontierPerRow: number; stakesPerRow: number; splitsRows: boolean;
  units: { unitId: string; docs: { docId: string; docType: string; title: string | null }[]; missing: string[]; lookups: Lookup[] }[] };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const body = await r.json();
  if (!r.ok) throw Object.assign(new Error(body.error ?? (body.errors ?? []).join("\n") ?? r.statusText), { body });
  return body as T;
}
const post = <T,>(path: string, body: unknown) =>
  call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const api = {
  meta: () => call<Meta>("/api/meta"),
  templates: () => call<Template[]>("/api/templates"),
  template: (id: string) => call<Template>(`/api/templates/${id}`),
  saveTemplate: (t: Template) => post<{ ok: true; id: string; version: number }>("/api/templates", t),
  reviews: () => call<ReviewItem[]>("/api/reviews"),
  review: (id: string) => call<{ review: Review; instance: ReviewInstance }>(`/api/reviews/${id}`),
  launch: (b: { templateId: string; name: string; documents: DocSelector; uploaded: string[]; model: string }) =>
    post<{ id: string; jobId: string }>("/api/reviews", b),
  deleteTemplate: (id: string) => call<{ ok: true; trash: string }>(`/api/templates/${id}`, { method: "DELETE" }),
  deleteReview: (id: string) => call<{ ok: true; runs: number; trash: string }>(`/api/reviews/${id}`, { method: "DELETE" }),
  runs: (id: string) => call<RunSummary[]>(`/api/reviews/${id}/runs`),
  startRun: (id: string, model: string) => post<{ jobId: string }>(`/api/reviews/${id}/runs`, { model }),
  job: (jobId: string) => call<Job>(`/api/jobs/${jobId}`),
  run: (runId: string) => call<RunResult>(`/api/runs/${runId}`),
  docs: (filters: Record<string, string> = {}) => call<DocumentMeta[]>(`/api/docs?${new URLSearchParams(filters)}`),
  source: (docId: string, docVersion: string, page: number) =>
    call<{ doc: DocumentMeta; page: PageRecord; text: string }>(`/api/source?${new URLSearchParams({ docId, docVersion, page: String(page) })}`),
  stage: (file: File) => call<{ docId: string; filename: string; duplicateOf?: string }>(
    `/api/uploads?${new URLSearchParams({ filename: file.name })}`, { method: "POST", body: file }),
  process: (docIds: string[], model: string) => post<Proposal[]>("/api/uploads/process", { docIds, model }),
  confirm: (items: { docId: string; fields: MetadataFields }[]) => post<DocumentMeta[]>("/api/uploads/confirm", { items }),
  preflight: (templateId: string, picked: string[]) => post<Preflight>("/api/preflight", { templateId, picked }),
  exportUrl: (id: string, runId: string) => `/api/reviews/${id}/export.csv?runId=${runId}`,
};

// ── hash routes ──
export type Route =
  | { name: "tasks" }
  | { name: "launch"; templateId: string }
  | { name: "reviews" }
  | { name: "review"; reviewId: string; runId?: string }
  | { name: "source"; reviewId: string; runId: string; rowId: string; questionId: string }
  | { name: "templates" }
  | { name: "template"; templateId?: string; copyOf?: string };

export function parseRoute(hash: string): Route {
  const p = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  if (p[0] === "launch" && p[1]) return { name: "launch", templateId: p[1] };
  if (p[0] === "templates" && p[1] === "new") return { name: "template", copyOf: p[2] };
  if (p[0] === "templates" && p[1]) return { name: "template", templateId: p[1] };
  if (p[0] === "templates") return { name: "templates" };
  if (p[0] === "reviews" && p[1] && p[2] === "runs" && p[3] && p[4] === "source")
    return { name: "source", reviewId: p[1], runId: p[3], rowId: p[5], questionId: p[6] };
  if (p[0] === "reviews" && p[1]) return { name: "review", reviewId: p[1], runId: p[2] === "runs" ? p[3] : undefined };
  if (p[0] === "reviews") return { name: "reviews" };
  return { name: "tasks" };
}

const e = encodeURIComponent;
export const href = {
  tasks: () => "#/",
  launch: (t: string) => `#/launch/${e(t)}`,
  reviews: () => "#/reviews",
  review: (id: string, runId?: string) => `#/reviews/${e(id)}${runId ? `/runs/${runId}` : ""}`,
  source: (id: string, runId: string, rowId: string, q: string) => `#/reviews/${e(id)}/runs/${runId}/source/${e(rowId)}/${e(q)}`,
  templates: () => "#/templates",
  newTemplate: (copyOf?: string) => `#/templates/new${copyOf ? `/${e(copyOf)}` : ""}`,
  editTemplate: (id: string) => `#/templates/${e(id)}`,
};

// Files dropped on a task card, handed to the launch page (hash routing cannot carry File objects).
export const dropped = new Map<string, File[]>();
// Run started by the launch page, so the review page can show its progress straight away.
export const launchedJobs = new Map<string, string>();
