# Bulk review for regulatory affairs

Dec 2, 2026 · Amogh Ganjikunta

## The brief, and where each part is

| The brief asks for | What is there |
|---|---|
| A product: frontend and backend | A React and Blueprint UI (template builder, launch, results grid, evidence panel, source viewer) over a Node API and review engine |
| The three asks | All three run end to end at the brief's sizes: 40 CMC sections, 120 letters, 15 stability protocols (Results) |
| Citations for each claim | Every answer carries a quote that code has checked against the parsed source. All 10,129 shipped citations re-verify |
| Scale to 100k+ concurrent runs | Built: the cell-level job store, the cache and the shared limiter. Designed, not run: the Postgres worker path (Scale) |
| Free choice of stack, DB, queue, models, structured outputs, UI | The choices, and what I rejected (Design choices) |
| Working code, with evidence we can check | The finished runs ship in `data/runs`. `npm run eval` and `scripts/verify-citations.ts` reproduce every number offline, with no API key. 75 tests pass |

Run: `npm ci`, parse the library (`scripts/parse_corpus.py`), then `npm run build && npm start`. The UI is on
:5180, and it runs an offline model without a key. The README has the details.

## What I built

A review engine where each ask is a template (a list of typed questions), not code. An analyst picks a template and
a set of documents and gets back a grid: one row per document, or one row per item found in it (each excipient, each
request in a letter). Clicking a cell opens the source page with the quote highlighted. Rows that need a person (a
contradiction, a partially met item, a past-due date) are counted and stepped through with Next flagged.

## Results

| Ask | Documents | Rows | Checked against an outside answer key | Cost |
|---|---|---|---|---|
| CMC: excipient grade, justification, guidance, contradicts spec? | 40 quality assessment reports (30 EMA, 10 FDA) | 342 excipients | Key excipients found 310/340; rows that are real excipients 311/335; spec check agrees 323/334 | $31.63 |
| HA letters: commitment, due date, met, owner | 120 FDA complete response letters | 1,932 requests | Owner 1,326/1,336; Met? 248/250 where a later approval exists; resubmission deadline 118/120; request coverage 46/74 topics | $59.73 |
| Stability: the six questions | 15 quality assessment reports (9 FDA, 6 EMA) | 15 protocols | Study storage fits the label 12/15 | $0.96 |

**The keys and their totals.** The keys come from DailyMed and EU SmPC excipient lists, openFDA, the FDA
PMR/PMC database, and arca.inc's topic tags for the same letters. They are kept out of the library, so a review
cannot read its own key. In the CMC row, 340 is the number of excipients the keys list for 38 products (2 have no
key). 335 is our rows for those 38 products, and 334 of them have a spec answer. In the letters row, 596 owner
rows are not scored: the file holds several letters, the key redacts the addressee, or our copy lacks it. Where no
later approval exists, Met? correctly says "cannot determine" for all 1,682 requests. The letters cost includes $21.82 to re-run 23 letters
whose scanned pages were first missed (below). Of the three stability
misses, two are scanned PDFs that came back "not found". The third answer gave the table's headings without the
temperatures.

**Stand-ins for our documents.** Internal specs are not public, so "the current spec" is the approved label's
excipient list. A complete response letter lists deficiencies, not commitments, so each deficiency stands in for
something we must resolve. True commitments (PMRs and PMCs) appear in approval letters, and the template follows
them there. The due-date question reads a later approval letter's PMR/PMC dates first: the due date is the item's
own (not the resubmission rule) 11/11, and it matches the FDA PMR/PMC database 4/5. Met? answers "partially met"
when an item reappears as a PMR/PMC. Owner is the sponsor contact the letter is addressed to. In use, it would come
from our tracker.

**Synthetic library.** A synthetic library with planted findings tests the internal-document versions. 260/262
answers are correct, the spec comparison gets 46/47 right, and 13/14 planted findings are found.

## How it works

1. **Parse once; code owns locations.** PyMuPDF cuts each PDF into page-bound chunks with offsets and word boxes.
   Scanned pages in an upload get an Apple Vision OCR text layer before parsing, and are marked as scanned.
2. **One cell, one model call, one typed answer.** Each answer type (text, date, choice, list, table) has a Zod
   schema, which the API enforces through structured outputs. The model returns chunk IDs and exact quotes, never
   pages or offsets.
3. **Code decides what counts.** A quote must appear in the chunk it names: exact match first, then a 0.95 fuzzy
   match. If an answer is invalid or a quote fails, the cell gets one retry on Opus. If that also fails, the cell is
   marked unverified (1 of 9,306 real cells), never guessed. A "not found" records what was read.
4. **Rows are found, then questioned.** A list question finds the items, and each item gets its own cells.
   Per-document questions, such as the resubmission deadline, are asked once per document.
5. **Comparisons resolve the right document.** eCTD lifecycle replay first, then metadata, then dates. If several
   documents fit, a person picks. Met? reads only documents filed after the letter.
6. **Durable and cached.** Every cell is a job row, cached on a hash of its documents, row, question, compared
   documents, model and engine version. A crash resumes, an unchanged rerun is free, and editing one question
   reruns only that column.

Stack: TypeScript on Node 22, React with Blueprint 5, SQLite (FTS5 index, job store and cache), and a Python parser.
Claude Haiku 5.5 by default, Opus 5.5 by measured risk.

## Design choices, and what I rejected

- **Code-verified quotes over model-reported citations.** Models invent page numbers, and a quote checked against
  the parsed text cannot point at the wrong place. It can still be a weak quote: on the synthetic library, 414/414
  citations verify, but 376/414 support the claim. That is why the evidence panel shows the quote.
- **Haiku by default, Opus by measured risk, over all-Opus.** Opus answers questions marked high stakes, and
  comparisons whose text is scanned, redacted or spread over several documents. Haiku matched Opus on 59/59
  synthetic comparisons at about one-seventh the cost ($0.23 vs $1.54). On the real runs, 43% of cells still went
  to Opus, because every FDA comparison is scanned or redacted.
- **No Opus re-check of every "not found".** Across 417 re-checks, Opus rarely found a real answer and mostly
  produced weak, unsupported ones. Those re-checks were about 60% of real-data cost.
- **Whole document when it fits, keyword search beyond, over a vector store.** The threshold is 400 chunks. All 212
  library documents fit (the largest has 222 chunks), so nothing here is missed by retrieval.
- **Templates as data, frozen per review, over code per task.** A fourth ask is a form, not a deploy.
- **A job table plus a content-addressed cache, over a workflow engine for now.** One store, and the cache doubles
  as dedupe across runs.

## Scale to 100k+ concurrent runs

The unit of work is the cell, not the run. 100,000 runs of a 1,000-cell review is 100 million model calls, so the
limit is model throughput and rate limits, not the queue.

- **Built.** The engine reaches job state only through five `Store` methods, so Postgres becomes a second
  implementation and needs no rewrite. One limiter caps model calls in flight across all reviews (`RA_MAX_CALLS`).
  Slow calls are hedged, and each document's cells start as soon as its rows exist.
- **Designed, not run.** `infra/postgres/` holds the schema and the worker queries, which pass the PostgreSQL 16
  parser: claim jobs with `FOR UPDATE SKIP LOCKED`, leases so a dead worker's jobs return, backoff through
  `not_before`, and priority so interactive runs beat batch. Planned: stateless workers sharing a token budget per
  model, PDFs and page images in object storage, and parsing as its own job type.
- **Tradeoffs.** Postgres as the queue keeps one system and transactional job state. If claims become the
  bottleneck, partition by run, or move dispatch to SQS or Temporal. Runs nobody is watching go through the Batch
  API: half the price, hours of latency. At 500k+ documents, keyword search needs a hybrid (pgvector or OpenSearch).
- **Today.** Runs execute inside the server process, on SQLite.

## Known gaps

- **Request recall and precision.** 28 of the 74 topics arca.inc tags in these letters never become rows. Going
  the other way, 268 of the 1,932 rows mention resubmission, mostly letter boilerplate ("resubmit within one
  year"). This is the highest-value fix.
- **Scanned pages were first missed.** OCR used to be a manual pre-step, so 53 image-only pages in 23 letters
  parsed to no text and were never read. The final check caught it: upload now runs OCR, every page in the library
  has text, and those 23 letters were re-run (the numbers above include this).
- **Met? is "cannot determine" for 1,684 of 1,932 requests.** The library holds no responses or trackers of ours,
  only 12 later approval letters. It says so rather than guessing.
- **Seven columns have no public answer key.** Grade, justification, guidance, timepoints, criteria, deviations and
  bracketing are scored only on the synthetic library.
- **The retrieval path beyond 400 chunks is untested on real data.** Real CSRs and Module 3 sections run to
  thousands of pages.
- **No GxP controls** (21 CFR Part 11 / Annex 11): no sign-in, audit trail or e-signature. The 1,932-row grid
  renders slowly.

## Given another week

1. **Request recall.** Split letters by heading, check the item list against the headings, and drop boilerplate.
2. **Hand labels.** About 20 per unkeyed question, for real accuracy numbers on every column. A 40-row sample is
   already drawn (`npm run label`).
3. **Postgres `Store` and a worker process.** Load-test claims and the shared limiter with the offline model.
4. **Commitments from the right source.** Approval-letter PMRs/PMCs, plus our own responses, meeting minutes and
   trackers for Met?.
5. **Reviewer sign-off per cell** (accept, correct, comment). This is both the audit trail and a source of new
   eval labels.
