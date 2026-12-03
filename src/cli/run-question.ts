// npm run run-question -- <reviewId> <questionId> [--model mock|anthropic] [--docs ID,ID] [--fault qid:tier:fault] [--show rowId]
import { mkdirSync, writeFileSync } from "node:fs";
import { loadReviews } from "../catalog.ts";
import { Index } from "../db.ts";
import { runReview } from "../engine/run.ts";
import { DEFAULT_ROUTING, Store, type Routing } from "../engine/store.ts";
import { AnthropicModel } from "../model/anthropic.ts";
import { MockModel, type Fault, type Faults } from "../model/mock.ts";
import type { Tier } from "../model/types.ts";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
let [reviewId, questionId] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const store = new Store();
const resume = flag("resume");
const header = resume ? store.run(resume) : undefined;
if (resume && !header) { console.error(`no run ${resume} in data/state.sqlite`); process.exit(2); }
if (header) { reviewId = header.reviewId; questionId ??= "all"; }
if (!reviewId || !questionId) { console.error("usage: run-question <reviewId> <questionId|all> [--model mock|anthropic] [--routing risk|tiered|all-small|all-frontier] [--resume runId] [--docs A,B] [--fault q:tier:fault] [--show rowId]"); process.exit(2); }

// A resumed run uses the review exactly as it was when the run started.
const review = header?.review ?? loadReviews().find((r) => r.id === reviewId);
if (!review) { console.error(`no review "${reviewId}"`); process.exit(2); }

const faults: Faults = {};
for (const f of args.flatMap((a, i) => (args[i - 1] === "--fault" ? [a] : []))) {
  const [q, tier, fault] = f.split(":");
  (faults[q] ??= {})[tier as Tier] = fault as Fault;
}
const model = (header?.model ?? flag("model")) === "anthropic" ? new AnthropicModel() : new MockModel(faults);
const routing = (header?.routing ?? flag("routing") ?? DEFAULT_ROUTING) as Routing;
const docs = flag("docs")?.split(",");

const run = await runReview({ review, index: new Index(), model, questionIds: questionId === "all" ? undefined : [questionId],
  store, routing, runId: header?.runId,
  unitFilter: docs ? (u) => docs.includes(u.unitId) : undefined });

const RUNS = process.env.RA_RUNS ?? "data/runs"; // fixtures/runs for the sample reviews
mkdirSync(RUNS, { recursive: true });
const file = `${RUNS}/${run.runId}.json`;
writeFileSync(file, JSON.stringify(run, null, 2));

const short = (v: unknown) => { const s = JSON.stringify(v); return s.length > 70 ? s.slice(0, 67) + "..." : s; };
console.log(`review ${review.id} · question ${questionId} · model ${model.name} · ${run.scope.note}`);
const shownQs = questionId === "all" ? review.questions.filter((q) => q.id !== review.splitBy).map((q) => q.id) : [questionId];
for (const row of run.rows) for (const questionId of shownQs) {
  if (row.blocked) { console.log(`  ${row.rowId.padEnd(52)} BLOCKED ${row.blocked}`); continue; }
  const c = run.cells[row.rowId]?.[questionId];
  const where = c?.citations.map((x) => `${x.chunkId} [${x.charStart}-${x.charEnd}]`).join(", ") ?? "";
  console.log(`  ${(row.rowId + " / " + questionId).padEnd(52)} ${c?.status.padEnd(10)} ${c?.tier.padEnd(8)} ${c?.status === "ok" ? short(c.value) : ""}  ${where}`);
}
const counts = run.jobs.reduce<Record<string, number>>((m, j) => { const k = j.failureKind ?? j.status; m[k] = (m[k] ?? 0) + 1; return m; }, {});
const tokens = Object.values(run.cells).flatMap((r) => Object.values(r)).concat(Object.values(run.splitCells)).reduce((n, c) => n + c.tokensUsed, 0);
console.log(`jobs: ${JSON.stringify(counts)} · routing ${routing} · from cache ${run.cachedCells.length} · tokens: ${tokens} · saved ${file}`);
const show = flag("show");
if (show) {
  console.log(`\ncell ${show} / ${questionId}:`);
  console.log(JSON.stringify(run.cells[show]?.[questionId] ?? run.splitCells[show], null, 2));
  console.log(`attempts:`);
  console.log(JSON.stringify(run.attempts[`${show}|${questionId}`] ?? run.attempts[`${show}|${review.splitBy}`], null, 2));
}
