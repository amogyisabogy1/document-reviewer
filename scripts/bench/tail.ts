// Per-call latency for one review, no cache. node --env-file=.env scripts/bench/tail.ts <reviewId> <nDocs> <conc>
import { instance, toReview } from "../../src/catalog.ts";
import { Index } from "../../src/db.ts";
import { runReview } from "../../src/engine/run.ts";
import { AnthropicModel } from "../../src/model/anthropic.ts";
const [id, n, conc] = process.argv.slice(2);
const review = toReview(instance(id)!);
const inner = new AnthropicModel(); const calls: { ms: number; tier: string; q: string; tok: number }[] = [];
const model = { name: inner.name, proposeMetadata: inner.proposeMetadata.bind(inner), answer: async (req: any) => {
  const t = Date.now(); const r: any = await inner.answer(req);
  calls.push({ ms: Date.now() - t, tier: req.tier, q: req.question?.id ?? "?", tok: r.tokensUsed ?? 0 }); return r; } };
const keep = new Set<string>(); const t0 = Date.now();
await runReview({ review, index: new Index(), model: model as any, concurrency: Number(conc),
  unitFilter: (u) => { if (keep.size < Number(n)) keep.add(u.unitId); return keep.has(u.unitId); } });
console.log(`total ${((Date.now() - t0) / 1000).toFixed(1)}s, ${calls.length} model calls`);
calls.sort((a, b) => a.ms - b.ms);
const pct = (p: number) => calls[Math.min(calls.length - 1, Math.floor(p * calls.length))].ms;
console.log(`per call: median ${pct(0.5)}ms, p90 ${pct(0.9)}ms, max ${pct(1)}ms`);
for (const tier of ["small", "frontier"]) { const c = calls.filter((x) => x.tier === tier); if (c.length) console.log(` ${tier}: ${c.length} calls, median ${c[c.length >> 1].ms}ms, max ${c.at(-1)!.ms}ms`); }
console.log("slowest 5:", calls.slice(-5).map((c) => `${c.q}/${c.tier} ${c.ms}ms ${c.tok}tok`).join(" | "));
