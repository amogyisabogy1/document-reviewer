// Hand-labelling real runs, where there is no answer key.
//   npm run label -- sample <runId> [--n 40] [--seed 1]   -> data/labels/<runId>-sample.csv, one answer per line
//   npm run label -- score <file.csv>                     -> accuracy per question with a 95% interval
// A person fills the "correct" column with y or n (blank = skipped), after checking the quotes in the PDF.
// The sample is drawn at random (seeded, so it can be redrawn), from answered and not-found cells alike.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { RunResult } from "../engine/run.ts";
import { interval } from "../eval/stats.ts";
import { loadInstances, toReview } from "../catalog.ts";

const [cmd, arg, ...rest] = process.argv.slice(2);
const flag = (n: string, d: number) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? Number(rest[i + 1]) : d; };
const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const HEAD = ["row", "question", "status", "answer", "evidence", "correct", "comment"];

function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

if (cmd === "sample" && arg) {
  const file = ["data/runs", "fixtures/runs", "fixtures/eval-runs"].map((d) => `${d}/${arg}.json`).find(existsSync);
  if (!file) { console.error(`no run ${arg}`); process.exit(2); }
  const run = JSON.parse(readFileSync(file, "utf8")) as RunResult;
  const inst = loadInstances().find((i) => i.id === run.reviewId)!;
  const review = toReview(inst);
  const cells = run.rows.flatMap((row) => review.questions.filter((q) => q.id !== review.splitBy)
    .map((q) => ({ row, q, c: run.cells[row.rowId]?.[q.id] })).filter((x) => x.c));
  let s = flag("seed", 1);
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const picked = cells.map((x) => ({ x, k: rnd() })).sort((a, b) => a.k - b.k).slice(0, flag("n", 40)).map((p) => p.x);
  const lines = [HEAD.join(",")];
  for (const { row, q, c } of picked) {
    const v = c!.status === "ok" ? JSON.stringify(c!.value) : "";
    const ev = c!.citations.map((x) => `${x.docId} p.${x.page}: "${x.quote.replace(/\s+/g, " ")}"`).join(" || ") || c!.searchedScope || "";
    lines.push([row.rowId.replace(/^UP-/, ""), q.name, c!.status, v, ev, "", ""].map(esc).join(","));
  }
  mkdirSync("data/labels", { recursive: true });
  const out = `data/labels/${arg}-sample.csv`;
  writeFileSync(out, "﻿" + lines.join("\r\n"));
  console.log(`${picked.length} answers sampled from ${cells.length} → ${out}\nFill "correct" with y or n, then: npm run label -- score ${out}`);
} else if (cmd === "score" && arg) {
  const rows = parseCsv(readFileSync(arg, "utf8").replace(/^﻿/, ""));
  const h = rows[0]; const qi = h.indexOf("question"), ci = h.indexOf("correct");
  const by = new Map<string, { y: number; n: number }>();
  for (const r of rows.slice(1)) {
    const v = (r[ci] ?? "").trim().toLowerCase();
    if (!v) continue;
    const e = by.get(r[qi]) ?? { y: 0, n: 0 }; e.n++; if (v.startsWith("y")) e.y++; by.set(r[qi], e);
  }
  let Y = 0, N = 0;
  for (const [q, e] of by) { Y += e.y; N += e.n; console.log(`  ${q.padEnd(28)} ${e.y} / ${e.n} correct   ${interval(e.y, e.n)}`); }
  console.log(`  ${"all".padEnd(28)} ${Y} / ${N} correct   ${interval(Y, N)}`);
  if (!N) console.log("  (no labels yet: fill the correct column with y or n)");
} else {
  console.error("usage: label sample <runId> [--n 40] [--seed 1] | label score <file.csv>"); process.exit(2);
}
