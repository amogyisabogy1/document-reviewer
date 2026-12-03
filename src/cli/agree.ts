// npm run agree -- <baselineRunId> <otherRunId>
// For real data with no answer key: how often does a cheaper run give the same answers as the baseline
// (usually the run where comparisons used the most capable model)? Compares cells row by row.
//   choice / date  -> same status and same value
//   text / list / table -> same status only (wording differs between models even when both are right)
// Prints agreement per question with a 95% interval, the cost of each run, and every choice that changed.
import { existsSync, readFileSync } from "node:fs";
import type { RunResult } from "../engine/run.ts";
import { interval } from "../eval/stats.ts";
import { runCost } from "../summary.ts";
import { loadInstances, toReview } from "../catalog.ts";

const [a, b] = process.argv.slice(2);
if (!a || !b) { console.error("usage: agree <baselineRunId> <otherRunId>"); process.exit(2); }
const load = (id: string): RunResult => {
  for (const d of ["data/runs", "fixtures/runs", "fixtures/eval-runs"]) if (existsSync(`${d}/${id}.json`)) return JSON.parse(readFileSync(`${d}/${id}.json`, "utf8"));
  throw new Error(`no run ${id} in data/runs, fixtures/runs or fixtures/eval-runs`);
};
const base = load(a), other = load(b);
const inst = loadInstances().find((i) => i.id === base.reviewId);
const review = inst ? toReview(inst) : undefined;
const qs = review?.questions.filter((q) => q.id !== review.splitBy) ?? [];
const val = (c: { value: unknown } | undefined) => JSON.stringify(c?.value ?? null);
console.log(`${base.reviewId}\nbaseline ${a.slice(0, 8)} (${base.routing})  vs  ${b.slice(0, 8)} (${other.routing})\n`);
const changes: string[] = [];
let allSame = 0, allN = 0;
for (const q of qs) {
  let same = 0, n = 0;
  for (const row of base.rows) {
    const x = base.cells[row.rowId]?.[q.id], y = other.cells[row.rowId]?.[q.id];
    if (!x || !y) continue;
    n++;
    const exact = q.answer === "choice" || q.answer === "date";
    const ok = x.status === y.status && (!exact || x.status !== "ok" || val(x) === val(y));
    if (ok) same++;
    else if (q.answer === "choice") changes.push(`  ${q.name}: ${row.rowId.replace(/^UP-/, "").slice(0, 90)}: ${x.status === "ok" ? val(x) : x.status} -> ${y.status === "ok" ? val(y) : y.status}`);
  }
  allSame += same; allN += n;
  console.log(`  ${q.name.padEnd(24)} ${String(same).padStart(4)} / ${String(n).padEnd(4)} agree   ${interval(same, n)}   (${q.answer}${q.compareTo ? ", comparison" : ""})`);
}
console.log(`  ${"all".padEnd(24)} ${String(allSame).padStart(4)} / ${String(allN).padEnd(4)} agree   ${interval(allSame, allN)}`);
const ca = runCost(base), cb = runCost(other);
console.log(`\ncost: baseline $${ca.actual.toFixed(2)} · other $${cb.actual.toFixed(2)}`);
if (changes.length) console.log(`\nchoices that changed (${changes.length}):\n${changes.join("\n")}`);
