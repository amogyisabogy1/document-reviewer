// npm run eval -- [--runs runId,runId,...] [--model anthropic|mock]
// Scores the given runs (default: the latest run of each review with ground truth, for --model)
// The first part scores the sample reviews on the synthetic test library (fixtures/) against its planted ground truth;
// the second scores the app's reviews on real documents against outside answer keys.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { loadInstances, toReview } from "../catalog.ts";
import { Index } from "../db.ts";
import type { RunResult } from "../engine/run.ts";
import { score, type Score } from "../eval/score.ts";
import { interval } from "../eval/stats.ts";
import { kindOf, scoreReal, type Key, type Tally } from "../eval/real.ts";
import { runCost } from "../summary.ts";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const GT = "fixtures/corpus/ground_truth.json", FIX_INDEX = "data/fixtures-index.sqlite";
const gt = existsSync(GT) && existsSync(FIX_INDEX) ? JSON.parse(readFileSync(GT, "utf8")) : { reviews: {} };
// The planted ground truth covers only the sample reviews in fixtures/reviews (synthetic library).
const instances = loadInstances("fixtures/reviews").filter((i) => gt.reviews[i.templateId] && i.uploaded.length === 0);
// Sample-review runs live in fixtures/runs; experiment runs (other routing rules) in fixtures/eval-runs, included
// only when named with --runs. The app's runs are in data/runs.
const dirs = ["data/runs", "fixtures/runs", ...(process.argv.includes("--runs") ? ["fixtures/eval-runs"] : [])];
const all: RunResult[] = dirs.filter(existsSync).flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(`${d}/${f}`, "utf8")) as RunResult)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
const wanted = flag("runs")?.split(",");
const model = flag("model") ?? "anthropic";
const index = new Index("data/index.sqlite");
const fixIndex = instances.length ? new Index(FIX_INDEX) : index;
if (!instances.length) console.log("(synthetic test library not built: run the fixtures step in README; skipping its scores)");

const results: { reviewId: string; run: RunResult; s: Score }[] = [];
for (const inst of instances) {
  const r = toReview(inst);
  const run = wanted ? all.find((x) => wanted.includes(x.runId) && x.reviewId === r.id)
    : all.find((x) => x.reviewId === r.id && x.model === model && r.questions.every((q) => q.id === r.splitBy ||
        Object.values(x.cells).some((row) => row[q.id])));
  if (run) results.push({ reviewId: r.id, run, s: score(gt, r, run, fixIndex, inst.templateId) });
  else console.log(`(no complete ${model} run for ${r.id}; skipped)`);
}

const sum = (f: (s: Score) => number) => results.reduce((n, x) => n + f(x.s), 0);
const pad = (l: string, v: string) => `${l.padEnd(32)}${v.padStart(14)}`;
const plants = results.flatMap((x) => x.s.plants);
console.log("");
const found = plants.filter((p) => p.found).length;
console.log(pad("planted findings found", `${found} / ${plants.length}`) + `   95% interval ${interval(found, plants.length)}`);
const correct = sum((s) => Object.values(s.perQuestion).reduce((n, p) => n + p.correct, 0));
const answered = sum((s) => Object.values(s.perQuestion).reduce((n, p) => n + p.ok, 0));
console.log(pad("answers correct", `${correct} / ${answered}`) + `   95% interval ${interval(correct, answered)}`);
console.log(pad("false positives", `${sum((s) => s.falsePositives.length) + sum((s) => s.legitDifferenceFlagged)}`));
console.log(pad("citations verified", `${sum((s) => s.citations.verified)} / ${sum((s) => s.citations.claimed)}`));
console.log(pad("citations supporting the claim", `${sum((s) => s.citations.supporting)} / ${sum((s) => s.citations.checked)}`));
console.log(pad("not_found correct", `${sum((s) => s.notFound.correct)} / ${sum((s) => s.notFound.expected)}`));
console.log(pad("tokens used", sum((s) => s.tokens).toLocaleString("en-US")));
const costs = results.map((x) => runCost(x.run));
const actual = costs.reduce((n, c) => n + c.actual, 0), allF = costs.reduce((n, c) => n + c.allFrontier, 0);
// Runs made before cost tracking have attempts without a cost: say so instead of printing $0.00.
const untracked = results.some((x) => Object.values(x.run.attempts ?? {}).flat().some((a) => a.tokensUsed > 0 && a.costUSD == null));
console.log(untracked ? pad("cost", "not recorded") + "   (these runs predate cost tracking)"
  : pad("cost", `$${actual.toFixed(2)}`) + `   all on the most capable model: about $${allF.toFixed(2)}` +
    (allF ? ` (${Math.round((1 - actual / allF) * 100)}% less)` : ""));
console.log(pad("routing", [...new Set(results.map((x) => x.run.routing))].join(", ")));

for (const { reviewId, run, s } of results) {
  console.log(`\n${reviewId}  (run ${run.runId.slice(0, 8)}, ${run.model}, ${s.rows.built} rows${s.rows.expected ? ` of ${s.rows.expected} expected` : ""})`);
  if (s.rows.missing.length) console.log(`  rows missing: ${s.rows.missing.join(", ")}`);
  if (s.rows.extra.length) console.log(`  rows not in ground truth: ${s.rows.extra.join(", ")}`);
  for (const [q, p] of Object.entries(s.perQuestion)) {
    console.log(`  ${q.padEnd(14)} correct ${String(p.correct).padStart(3)} / ${String(p.ok).padEnd(3)} answered · not_found ${p.notFound} · unverified ${p.unverified}   (${interval(p.correct, p.ok)})`);
  }
  for (const p of s.plants) console.log(`  ${p.found ? "✓" : "✗"} ${p.id.padEnd(26)} ${p.rowId}`);
  if (s.legitDifferenceFlagged) console.log(`  ✗ legitimate market difference was flagged`);
  for (const f of s.falsePositives) console.log(`  false positive: ${f.rowId} / ${f.qid} = ${f.got}`);
  for (const w of s.notFound.wrong) console.log(`  not_found but the answer exists: ${w.rowId} / ${w.qid}`);
}

// ───────── Real documents, scored against outside answer keys ─────────
// corpus/real/answer-key.json is built by scripts/compile_real_keys.py from DailyMed, EU SmPCs, openFDA, the FDA
// PMR/PMC database and arca.inc. It checks part of each task; the rest needs a person (see `npm run label`).
if (existsSync("corpus/real/answer-key.json")) {
  const key = JSON.parse(readFileSync("corpus/real/answer-key.json", "utf8")) as Key;
  // Every review in data/reviews is on real documents (the synthetic ones live in fixtures/), uploaded or picked.
  const real = loadInstances().filter((i) => kindOf(i.templateId));
  console.log(`\n\nREAL DATA (outside answer keys: DailyMed, EU SmPC, openFDA, FDA PMR/PMC database, arca.inc)`);
  const totals: Record<string, Tally> = {};
  for (const inst of real) {
    const r = toReview(inst);
    const run = wanted ? all.find((x) => wanted.includes(x.runId) && x.reviewId === r.id)
      : all.find((x) => x.reviewId === r.id && x.model === model);
    if (!run) continue;
    const s = scoreReal(kindOf(inst.templateId)!, run, key, (id) => index.doc(id), (id) => {
      const d = index.doc(id);
      return d ? index.chunks(d.docId, d.docVersion).map((c) => c.text).join(" ") : "";
    }, (app, date) => index.docs({ docType: "approval-letter" }).some((a) =>
      a.applicationNumber?.includes(app) && !!a.submissionDate && a.submissionDate > date));
    if (!Object.keys(s.parts).length) continue;
    console.log(`\n${inst.name}  (run ${run.runId.slice(0, 8)}, ${s.units} documents${s.unkeyed.length ? `, ${s.unkeyed.length} with no key` : ""})`);
    for (const [name, t] of Object.entries(s.parts)) {
      if (t.n) console.log(`  ${name.padEnd(40)} ${`${t.k} / ${t.n}`.padStart(10)}   (${interval(t.k, t.n)})`);
      const tt = (totals[`${s.kind}: ${name}`] ??= { k: 0, n: 0, misses: [] });
      tt.k += t.k; tt.n += t.n;
      if (name.startsWith("info:")) {
        console.log(`      (the assessment report gives the shelf life at approval; the SmPC is today's, often extended since)`);
        continue;
      }
      const wrong = t.misses.filter((m) => !m.includes("not scored")), skipped = t.misses.length - wrong.length;
      const shown = process.argv.includes("--misses") ? wrong : wrong.slice(0, 3);
      for (const m of shown) console.log(`      ✗ ${m}`);
      if (shown.length < wrong.length) console.log(`      … ${wrong.length - shown.length} more (--misses to list all)`);
      if (skipped) console.log(`      · ${skipped} not scored: the key does not apply (see src/eval/real.ts)`);
    }
  }
  console.log(`\nNo outside key exists for: grade, justification, guidance cited; commitment wording; stability timepoints,`);
  console.log(`acceptance criteria, deviations, bracketing. Those need hand labels (npm run label).`);
}
