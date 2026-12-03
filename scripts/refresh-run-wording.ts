// One-off: rewrite the engine-written explanations in saved runs into the current plain-language wording.
// Touches only text the engine generates (comparison explanations, "what was searched", engine notes).
// Never touches values, citations, quotes or the model's own notes. A comparison explanation is only
// replaced when the regenerated one names exactly the same documents as the saved one.
// Usage: node scripts/refresh-run-wording.ts            (dry run: counts only)
//        node scripts/refresh-run-wording.ts --write
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { loadInstances, toReview } from "../src/catalog.ts";
import { Index } from "../src/db.ts";
import type { RunResult } from "../src/engine/run.ts";
import { resolveRelated } from "../src/resolve.ts";
import type { DocSelector } from "../schema/types.ts";

const write = process.argv.includes("--write");
const index = new Index();
const reviews = new Map(loadInstances().map((i) => [i.id, toReview(i)]));
const ids = (t: string) => new Set(t.match(/\b[A-Z][A-Z0-9]+(?:-[A-Z0-9]+)+\b(?= v\d)/g) ?? []);
const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

const SCOPE: [RegExp, string | ((...m: string[]) => string)][] = [
  [/\(all 1 pages/g, "(1 page"],
  [/, text from OCR/g, ", scanned text"],
  [/Keyword retrieval, top (\d+) of (\d+) chunks: /g, (_m, a, b) => `Searched by keyword and read the ${a} most relevant of ${b} passages: `],
  [/\. Pages not listed were not read\./g, ". Other pages were not read."],
  [/No documents of type (.+?) in this row's documents \(.*?\); nothing was searched\./g, (_m, t) => `This row has no ${t.replace(/-/g, " ")} documents to read, so nothing was searched.`],
  [/ Compared side: /g, " For the comparison: "],
  [/Nothing to read on the compared side: /g, "There was nothing to compare against. "],
];

let files = 0, resolutions = 0, skipped = 0, scopes = 0, notes = 0;
for (const f of readdirSync("data/runs").filter((x) => x.endsWith(".json"))) {
  const path = `data/runs/${f}`;
  const run = JSON.parse(readFileSync(path, "utf8")) as RunResult;
  const review = reviews.get(run.reviewId);
  if (!review) continue;
  let changed = false;
  for (const row of run.rows) for (const [qid, cell] of Object.entries(run.cells[row.rowId] ?? {})) {
    const q = review.questions.find((x) => x.id === qid);
    if (cell.resolution && /^Rung |No \S+ found for .* at any rung|candidate .* documents/.test(cell.resolution) && q?.compareTo?.from === "related") {
      const doc = index.doc(row.unitId);
      if (doc) {
        const fresh = resolveRelated(index, q.compareTo as Extract<DocSelector, { from: "related" }>, doc).text;
        if (same(ids(fresh), ids(cell.resolution.split(" Against the pending")[0].split(" The pending version")[0]))) {
          const pv = cell.resolution.match(/Against the pending version, this would be: (.+?)\.$/);
          const tail = pv ? ` Against the newer version, the answer would be: ${pv[1]}.`
            : / The pending version was not assessed/.test(cell.resolution) ? " The newer version was not checked for this item." : "";
          cell.resolution = fresh + tail; resolutions++; changed = true;
          if (cell.searchedScope?.startsWith("Nothing to read on the compared side: ")) cell.searchedScope = `There was nothing to compare against. ${fresh}`;
        } else skipped++;
      }
    }
    if (cell.searchedScope) {
      let s = cell.searchedScope;
      for (const [re, to] of SCOPE) s = s.replace(re, to as never);
      if (s !== cell.searchedScope) { cell.searchedScope = s; scopes++; changed = true; }
    }
    if (cell.note === "Decided without a model call: no related document qualified for comparison.") {
      cell.note = "Answered without reading further, because there was nothing to compare against."; notes++; changed = true;
    }
  }
  if (changed) { files++; if (write) writeFileSync(path, JSON.stringify(run, null, 2)); }
}
console.log(`${write ? "updated" : "would update"} ${files} runs: ${resolutions} comparison explanations, ${scopes} search descriptions, ${notes} engine notes; ${skipped} left as they were (regenerated text named different documents)`);
