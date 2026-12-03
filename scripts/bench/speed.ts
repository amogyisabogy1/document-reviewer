// Time one review at several concurrency levels, no cache (every cell is a real model call).
// node --env-file=.env scripts/bench/speed.ts <reviewId> <nDocs> <conc,conc,...>
import { instance, toReview } from "../../src/catalog.ts";
import { Index } from "../../src/db.ts";
import { runReview } from "../../src/engine/run.ts";
import { AnthropicModel } from "../../src/model/anthropic.ts";
const [id, n, concs] = process.argv.slice(2);
const review = toReview(instance(id)!);
const index = new Index();
const keep = new Set<string>();
for (const c of concs.split(",").map(Number)) {
  const t0 = Date.now(); let first = 0;
  const run = await runReview({ review, index, model: new AnthropicModel(), concurrency: c,
    unitFilter: (u) => { if (keep.size < Number(n)) keep.add(u.unitId); return keep.has(u.unitId); },
    onProgress: (_d, _t, phase) => { if (phase === "answering" && !first) first = Date.now(); } });
  const cells = Object.values(run.cells).reduce((s, x) => s + Object.keys(x).length, 0) + Object.keys(run.splitCells).length;
  console.log(`concurrency ${String(c).padStart(2)}: ${((Date.now() - t0) / 1000).toFixed(1)}s for ${cells} cells` +
    (first ? ` (rows built after ${((first - t0) / 1000).toFixed(1)}s)` : "") + `, $${(run.costUSD ?? 0).toFixed(3)}`);
}
