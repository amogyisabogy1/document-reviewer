// Re-check every citation stored in the shipped real-data runs against the parsed library (no API key needed).
// node scripts/verify-citations.ts      Prints, per run: citations checked, how many verify, unverified answers.
import { readdirSync, readFileSync } from "node:fs";
import { Index } from "../src/db.ts";
import { verifyQuote } from "../src/verify.ts";

const index = new Index();
let all = 0, okAll = 0;
for (const f of readdirSync("data/runs").filter((x) => x.endsWith(".json"))) {
  const run = JSON.parse(readFileSync(`data/runs/${f}`, "utf8"));
  let n = 0, ok = 0, unverified = 0;
  for (const row of Object.values(run.cells) as Record<string, { status: string; citations?: { chunkId: string; quote: string }[] }>[])
    for (const c of Object.values(row)) {
      if (c.status === "unverified") unverified++;
      for (const cl of c.citations ?? []) { n++; if (verifyQuote(index.chunk(cl.chunkId), cl.quote).verified) ok++; }
    }
  all += n; okAll += ok;
  console.log(`${run.reviewId}: ${ok} / ${n} citations verify; ${unverified} unverified answers`);
}
console.log(`all runs: ${okAll} / ${all}`);
process.exit(okAll === all ? 0 : 1);
