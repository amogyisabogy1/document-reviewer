# Handoff — bulk document review for regulatory affairs

> **Working log from development, kept for history. Run IDs and counts below may be out of date. For the current
> state read `SUMMARY.md` and `README.md`; `npm run eval` and `scripts/verify-citations.ts` give the current numbers.**

> **2 Dec, pre-demo audit (current state; supersedes the notes below where they differ).** Reviews in the app are the
> brief-size ones: CMC 40 reports (run `627ed362`, 343 rows), HA letters 120 CRLs (`baaafbf1`, 1,912 rows),
> stability 15 reports (`af0c73d8`), plus the user's "v2 ... and consequence" review (`f00ee64e`). All 23,786 stored
> citations re-checked: every one verified, every chunk ID exists in the index. Fixed: a list item named twice in one
> document (talc in core and coat) made two rows with the same rowId (cells collided); `runReview` now dedupes split
> items case-insensitively (test added, 73 tests), and the 2 duplicate rows were removed from the CMC run (backup in
> `data/trash/run-before-dedupe-20261202/`). `npm run smoke` / `screens` now point at these reviews and honor `BASE`.
> One-page summary for the walkthrough: `SUMMARY.md`.

> **2 Dec, demo cleanup.** App reviews: the three full real-data reviews (32 letters, 24 excipients, 24 stability)
> plus the user's own "AND consequences" review (left for the user to decide). The six smaller duplicate reviews are
> in data/trash. Ready-made cards are now the templates that run on the real library (cmc-excipients-eu-epar-test,
> ha-commitments, stability-eu-epar-test), named in the brief's words; the synthetic-library CMC and stability
> templates moved to fixtures/templates (tests load both folders via RA_TEMPLATES). Each card's picker offers every
> document its test review used (24 / 32 / 24).

> **2 Dec, speed + names.** Runs: shared limit of 64 Claude calls (src/model/anthropic.ts), 64 cells per run, SDK
> retries 6, each document's cells start when its own rows exist (no barrier), hedged duplicate after 5 s / 12 s
> (costUSD counts only the winner). Measured on 5 docs, cache off: stability 32 s -> 9 to 12 s; letters 60 s -> 37 s.
> The floor is now the single longest call: the request list of the longest letter (15 to 25 s). Uploads: incremental
> parse (58 s -> 0.6 s with nothing new; one new letter parsed + metadata proposed in 3.6 s; confirm 0.6 s), index in
> WAL mode. Reviews and templates renamed "<ask in the brief's words>: <exact document set>".

> **2 Dec, real-only sweep.** The app now holds only real documents (92: 32 letters, 12 approval letters, 24 EPAR
> quality reports, 24 product information) and 9 real reviews. Synthetic corpus, the 3 sample reviews and their 32
> runs moved to `fixtures/` (tests: `npm test` sets RA_INDEX/RA_REVIEWS; build with `npm run fixtures`). Removed to
> `data/trash/before-real-only-20261201T202859/` (full backup of index, reviews, runs there too): 2 reviews (synthetic
> NXF/RVS; a copy on off-topic uploads) and 4 off-topic uploads (a resume, astrobiology book, songbird paper, Stat 110
> handout). corpus/real is no longer parsed (it was 42 "unknown" docs, incl. the answer-key SmPCs). UI: no cost
> figures anywhere; model picker shown only when there is a choice (key set -> Claude only). Headless WebKit clicks
> are broken on this machine (macOS 26.6, Playwright webkit-2388: even a bare button), so home/picker/builder/delete
> UI tests cannot run here; smoke and screens pass.


Written 1 Dec 2026 at the end of a long build session, for a fresh session to pick up cold.
Read this first, then `README.md`, then `schema/types.ts`.

**2 Dec 2026: real-data eval and three "Real data test" reviews added (section 5, section 7 first bullets). Spend $6.89.**
**Section 9 (three reviews on real FDA data) is done (1 Dec 2026); results in section 5. Total spend about $13.10, plus $6.44 for the v5 due dates and about $0.25 for routing experiments.**

## 1. What this is, and where it stands

A tool where a regulatory affairs team runs a **review** (a template of questions over a set of documents) and gets back a
grid where every answer carries a **citation verified against its source**: the model returns chunk ID + exact quote,
code checks the quote is in that chunk (normalise → exact → difflib ≥ 0.95), and the page/offsets come from the parser,
never from the model. One generic engine; reviews are data (`templates/*.json`).

Status against the original spec (the spec text is in the first user message of the previous session; not saved as a file):

| Spec step | State |
|---|---|
| 1. Synthetic corpus + ground truth, data model, parse/chunk/index | Done |
| 2. One extract question end to end with verification | Done |
| 3. compareTo question (spec-lifecycle resolution) | Done |
| 4. Grid + evidence pane + source viewer (Blueprint 5) | Done |
| 5. Other two reviews as config only | Done |
| 6. Durable execution + eval harness (tiered vs all-frontier) | Done |
| Extra: templates vs review instances, drop-to-run launch flow, metadata proposal + confirm, real-data pilots | Done |
| UI redesign, page by page (user approves each from screenshots) | Start page, launch flow, template builder, review results page done. Still old: reviews list, document (source) viewer, templates list |
| Copy pass (section 8) | Done |
| Template builder rework after outside feedback (1 Dec) | Done: inputs worked out from questions (`ui/templateShape.ts`), collapsed question list, comparison as a sentence, no model toggle, list split after questions, live preview |

## 2. Run it

```sh
export PATH="$HOME/.local/node/bin:$PATH"     # Node 22 installed here (not Homebrew)
cd ~/ra-review
npm test            # 48 tests, node:test, all passing at handoff
npm run smoke       # renders every UI screen in jsdom against the running server
npm run ui-test     # real browser (Playwright WebKit): smoke + picker clicks + delete flow + screenshots to data/screens/
npm run build       # Vite → dist/
npm start           # http://127.0.0.1:5180 ; reads the API key from .env (see 'API key' below)
npm run eval -- --runs <id,id,id>            # score runs against corpus/ground_truth.json (synthetic only)
npm run run-question -- <reviewId> all --model anthropic [--routing all-frontier]
npm run run-question -- --resume <runId>     # finish an interrupted/budget-stopped run; finished cells come from cache
.venv/bin/python scripts/gen_corpus.py && .venv/bin/python -I scripts/parse_corpus.py   # rebuild synthetic corpus + index
```

**API key:** at the user's request the key is stored in `.env` (owner-only) and loaded by `npm start`. It was also pasted
into the previous chat, so it is in that transcript. If the project is shared beyond this laptop, rotate it.

## 3. Map of the code

| Path | What |
|---|---|
| `schema/types.ts` | Data model. Spec types verbatim at the top; every extension is marked |
| `schema/index.sql` | SQLite layout of the parse index |
| `scripts/gen_corpus.py`, `scripts/corpus_data.py` | Synthetic corpus + `corpus/ground_truth.json` from one table |
| `scripts/parse_corpus.py` | PyMuPDF parse: dedupe by hash, page-bounded chunks, doc-relative offsets, word boxes, page PNGs, OCR-page detection, eCTD backbones; merges `corpus/uploads/uploads.json` |
| `src/verify.ts` | Citation verification (TS port of difflib, checked against Python fixtures) |
| `src/resolve.ts` | "Current document" ladder: eCTD lifecycle replay → metadata → date → single/confirmed candidate |
| `src/retrieve.ts` | Read whole unit if ≤ 400 chunks, else BM25 top 15; writes `searchedScope` |
| `src/engine/cell.ts` | One cell: route, ask, validate, verify, retry; no-model shortcut when nothing to compare |
| `src/engine/run.ts` | Whole review: splitBy rows, pool, progress, budget stop (`maxCostUSD`) |
| `src/engine/store.ts` | `data/state.sqlite`: run headers, CellJobs, result cache keyed on cacheKey |
| `src/model/` | One `ModelClient` interface: `anthropic.ts` (Haiku 5.5 small, Opus 5.5 frontier, structured output, prompt caching, refusal fallback, $ cost) and `mock.ts` (deterministic, fault injection) |
| `src/catalog.ts` | Templates (`templates/`) and review instances (`data/reviews/`, frozen template snapshot) |
| `src/server.ts` | Local API + static UI; uploads → parse → metadata proposal → confirm; preflight; CSV export |
| `src/eval/score.ts`, `src/cli/eval.ts` | Scoring against ground truth |
| `ui/` | Blueprint 5 React: TaskHome (drop cards), Launch (3 steps), ReviewsList, ReviewPage (summary/inputs/grid/export), Results, Evidence, SourceViewer, Templates, TemplateBuilder |

## 4. Decisions that differ from, or extend, the spec

Deliberate; each was discussed with the user.

1. **Specs are 3.2.P.4.1 excipient specifications, not 3.2.P.5.1** (P.5.1 holds no excipient grades).
2. **Offsets are document-relative**; chunks never cross pages. **docVersion** = DMS label; `contentHash` stored separately.
3. **cacheKey** = hash(docIds+contentHashes, rowKey, full question JSON, resolved compare docs@version, model, routing, `ENGINE_VERSION`) — the spec's formula collided across docs/rows and served stale comparisons. Bump `ENGINE_VERSION` in `cell.ts` when validation rules change.
4. **Question extensions:** `onMissing` / `onAmbiguous` (choice the engine sets itself), `intents` (choice colour; `danger` = flagged everywhere incl. eval), `recheckNotFound` (opt-in).
5. **Bundle `matchOn`** may be a map docType → fields (stops two protocols of one product merging).
6. **Small-tier "not found" is no longer re-checked on Opus by default** (spec said always). Measured over 417 re-checks: Opus rarely found real answers Haiku missed and mostly produced weak, unsupported ones; it was ~60% of real-data cost. The one retry on invalid/unverifiable answers stays (fixed 5/6).
7. **"Not found" written as an answer** ("None reported…", "Not specified…", "The chunks state no…") is converted to not_found — only when the answer is *nothing but* that (tuned on ~1,850 real answers).
8. **Frontier-routed cells** get one retry on an invalid response (there is no bigger tier to escalate to).
9. **Templates vs instances:** a launched review freezes its template copy. Built-in templates are locked (duplicate to change).
10. **Launch:** only a template's `inputs.accepts` doc types become rows; anything else dropped is library reference (lets you drop responses with letters, specs with filings).
11. **HA template is v3:** `splitBy` per request (real CRLs hold 8–21 items), `onMissing: "cannot determine"` (not "not met": no evidence ≠ not met). The synthetic HA review keeps its frozen v2.
12. **Question wording** in the built-in templates was sharpened after real runs (commitment, owner, bracketing, "different market").
13. **related lookups can span types and time** (section 9): `alsoDocTypes` and `filedAfter` on a `related` selector; `filedAfter` skips the eCTD/sequence rungs and uses the most recent qualifying document after the row's date (`resolveAfter` in `src/resolve.ts`, tests in `test/resolveAfter.test.ts`). `ha-commitments` v4 "Met?" uses it to read later approval letters; answers resting on approval alone say so in the cell.
14. **Overdue follows the row's outcome.** A past due date is overdue only when the row is not settled (no option answer with a good outcome such as "met"); `rowSettled` / `isOverdueCell` in `src/summary.ts`, used by grid, evidence, source viewer and counts.
15. **`compareOptional`** on a non-choice comparison: the compared document may update the answer; when silent, the row's own document answers alone. `ha-commitments` **v5** "Due date" uses it: the postmarketing deadline when the approval letter carries the item forward (same test as "partially met"), otherwise the letter's own deadline.
16. **Routing (after the arca.inc "right model for every request" article).** `DEFAULT_ROUTING = "risk"` (`src/engine/store.ts`): fast model by default; frontier model for questions marked `stakes: "high"` ("A wrong answer here would be costly" in the builder) and for comparisons whose sent text is scanned (OCR pages), redacted ("(b) (4)", [REDACTED]) or spans several compared documents. Each cell records `routeReason`, shown in the evidence panel. Evidence: synthetic eval, Haiku matched Opus on 59/59 comparisons (95% interval 94% to 100%), 13/14 planted findings either way, $0.23 vs about $1.54 all-Opus. On the FDA data every comparison is scanned or redacted, so risk = tiered there (both FDA risk runs were 100% cache hits). Cache keys are shared between rules whenever the first model is the one the tiered rule would use, so experiments only pay for cells they route differently.
17. **Eval tooling:** Wilson 95% intervals and cost vs all-frontier in `npm run eval`; experiment runs live in `data/eval-runs/` (the app does not show them); `npm run agree -- <baseRun> <otherRun>` for real data without an answer key; `npm run label -- sample <runId>` / `label -- score <csv>` for hand labels (sample of 40 from the letters review waiting in `data/labels/`, unlabelled). Review page shows run cost and the all-frontier counterfactual (`runCost`).
18. Blueprint 5: `condensed` is `compact`; Tag has no outlined style (unverified = minimal warning Tag, never with a value). Export is CSV (UTF-8 BOM), not .xlsx.
19. **Due dates are the item's own; ha-commitments v6 (2 Dec).** v5 put the CRL's one-year resubmission rule
    ("within one year after the date of this letter...", 21 CFR 314.110 / 601.3) on every item: 491 of 495 due dates,
    so whole letters turned red as overdue. v6 "Due date" takes only a deadline set for the item (or its PMR/PMC
    deadline in the approval letter), else not found. The resubmission rule became its own question, "Resubmission
    deadline", with the new **`perDocument: true`** extension: asked once per document in a split review, shown on the
    document's line in the grid, counted once as "Resubmission deadline passed, outcome unknown" (letters with no
    settled item), never as overdue rows. Eval checks both (`src/eval/real.ts`: due date must not rest on the
    resubmission sentence; resubmission deadline = latest letter date in openFDA + 1 year).

## 5. Data and runs in the app

Reviews (`data/reviews/`) and their latest runs (`data/runs/<runId>.json`):

| Review | Data | Latest run | Notes |
|---|---|---|---|
| CMC excipient grade — synthetic | synthetic | `eb5bbffb…` | eval: planted findings 13/14 overall (see below) |
| HA commitments — synthetic (template v2) | synthetic | `82afb20a…` | |
| Stability protocols — synthetic | synthetic | `a4edaeae…` | |
| Real FDA CRLs — pilot (20 letters) | `corpus/real/crl/` (9 linked from arca.inc blog posts + 11 newest from openFDA CRL API; records in `crl-openfda.json`) | `6eb6b9c2…` | 306 request rows; metadata vs openFDA 20/20 on type, application, date, market; owner right where not redacted; "Met?" all "cannot determine" (no responses public); cost not tracked then (~$5–15) |
| CMC excipients — 14 real EU medicines | `corpus/real/epar/` (EMA EPAR quality sections + SmPC 6.1, cut from `epar-src/`) | `fdaa6ffc…` | 136 excipient rows; ~all SmPC excipients became rows; vs product information 133 consistent; $6.58 |
| Stability — 14 real EU medicines | same EPAR quality sections | `19e55b8c…` | $2.17 |
| CMC excipient grade (copy) — 12/1/2026 | 4 files the **user** uploaded | `40d55c32…` | user-created; leave alone |
| FDA approvals: excipients in 10 medicines | `corpus/real/fda/` (10 FDA product quality reviews, OCR; labels found by comparison) | `ccbde346…` | 66 excipient rows; 250/250 citations verified; 64 consistent with label, 1 differs (meropenem: review says sodium carbonate, label says sodium bicarbonate); bortezomib row blocked (excipient list redacted, OCR noisy: a real miss); $7.18 (hit the $7 cap at 253/260, resumed with user approval) |
| FDA approvals: what happened to 10 complete response letters | 10 CRLs, template v5 (v4 instance in data/trash) | `43fd3aa1…` | 205 request rows; 1,507/1,507 citations verified; Met? 200 met, 4 partially met (items carried into PMRs/PMCs), 1 cannot determine; v5 due dates: letter's deadline, or the postmarketing deadline when carried forward (4 partially met rows); 3 overdue; $5.48 (v4) + $6.44 (v5 due dates) |
| Real data test: excipients in 24 medicines | 10 FDA product quality reviews + 14 EPAR quality sections | `e0349273…` | 202 rows; outside key (DailyMed / SmPC 6.1): excipients found 183/193, rows real 184/192, label comparison 187/192; misses are Opadry blends, Zolpidem capsule shell, Konvomep flavour parts, Rybelsus formulation change; $0.19 (rest from cache) |
| Real data test: stability in 24 medicines | same 24 reports | `b2e3c192…` | storage vs label 20/23; shelf life equals today's SmPC 3/13 (info only: EPARs give the shelf life at approval, later extended); Scemblix answer says "store above 25°C" (source says do not); $0.05 |
| Real data test: 32 complete response letters (template v6) | same 32 letters | `01980e35…` | v6 due dates: item's own 9/9, PMR/PMC 5/6; resubmission deadline (once per letter) 29/32; overdue rows 86 -> 7 (4 real PMR/PMC deadlines, 3 are "resubmit within one year" items still in request lists: open item); 5 letters "resubmission deadline passed, outcome unknown"; $8.27 + $0.23 re-run for month-only dates. v5 run is in data/trash |
| (v5, in trash) Real data test: 32 complete response letters | 10 FDA CRLs + 20 pilot letters + 2 new (Spinraza 209531, atazanavir/ritonavir 205508, both OCR) | `65bb53cb…` | 541 rows; Met? 246/248 with a later approval letter, 293/293 "cannot determine" without one; owner = addressee 223/223 (where fair); PMR/PMC due dates 5/6; arca topics covered 27/37: request lists miss numbered product quality items (2020 bortezomib letter items 2 to 4); $6.65 |
| FDA approvals: stability in 10 medicines | 10 FDA product quality reviews | `072c8ab3…` | 91/91 citations; bracketing not found ×10 (checked: none of the reviews justify bracketing); $0.40 |

Templates: 3 built-in (`cmc-excipient-grade`, `ha-commitments` v4, `stability-protocols`), 2 test templates
(`cmc-excipients-eu-epar-test` v2 "Assessment reports: excipients (test)", `stability-eu-epar-test` v2 "Assessment reports: stability (test)" with shelf life split from commitment — keep or delete, ask the user), 1 user-created copy.

Synthetic eval (tiered vs all-frontier, before the re-check change): both 13/14 planted findings, 1 false positive
(cherry flavour: ground truth says "not comparable", Opus says "broader than spec" — open question whether the ground
truth is right), citations verified 100%; tiered ≈ $2.30 vs all-frontier ≈ $6.45; the only measured drop was 1
justification cell. Re-checks never changed a synthetic result, so removing them does not change these numbers.

## 6. Open items, roughly by value

0a. **(2 Dec) Request lists include the resubmission instruction as an item** in some letters ("Resubmit within one
   year..."), which duplicates the per-letter Resubmission deadline and shows as 3 overdue rows. Tell `requests` to
   leave it out (re-runs every row: about $8 to 15). Dates may now be YYYY-MM (month-only PMR/PMC deadlines).
0. **(2 Dec) Request lists miss quality deficiencies in some letters.** Found by the real-data eval (arca topics):
   the 2020 bortezomib letter's PRODUCT QUALITY items (2) to (4) never became rows; 761338 and Neffy also miss
   topics. The `requests` question likely stops early or prefers boilerplate. Fix the question or split per section,
   then re-score with `npm run eval`.

1. **"Met?" needs a real design** (parked by the user mid-discussion). Evidence that a commitment was met lives across
   many doc types (resubmission + response-to-CRL, replaced Module 3 leaves, meeting minutes, FDA acknowledgment,
   approval or a repeat CRL, 483 responses, CAPAs, commitment trackers). Needed: compareTo over **several doc types**,
   **only documents dated after the row's document** (currently no time filter — a real flaw), multiple citations,
   and a finer scale (filed / accepted / not met / cannot determine). Proposed: extend the synthetic corpus with these
   documents and planted outcomes, then measure.
2. **Known-product matching ignores market**: Claude mapped EU Blenrep/Steqeyma product info onto the US products
   already in the library (wrong application + market). Matching should key on product + market.
3. **Composite excipients** (Opadry, flavours, printing ink) are judged inconsistently (not comparable vs not listed vs
   consistent). Probably needs explicit guidance in the question or a dedicated choice.
4. **Split mixed questions**: EU stability "commitment" also asks shelf life; split into two questions.
5. ~~Run the "all-small" eval arm~~ done 1 Dec: matched Opus on 59/59 synthetic comparisons; risk routing is now the default.
6. **Hand-label a sample of the real runs** (e.g. 3 CRLs' request lists) to get real accuracy, not proxies.
7. OCR: solved without installing anything, using Apple Vision (`scripts/ocr/`, see section 9). Not yet wired into the
   upload flow: scanned uploads must be converted by hand first.
8. Scale: SQLite on one machine, full re-parse on every upload confirm, runs inside the server process; no auth, no
   audit trail (GxP), no semantic search (BM25 only beyond 400 chunks).
9. "What went in" lists anchors and uploads, not every bundle member. Old runs predate `$` cost tracking.

## 7. Gotchas

- **Real-data eval (2 Dec):** `npm run eval` now has a second part scored against `corpus/real/answer-key.json`
  (build: `.venv/bin/python -I scripts/compile_real_keys.py`; scorer `src/eval/real.ts`; sources in
  `corpus/real/TEST-DATA-SOURCES.md`). Keys are applied only where fair (owner: one letter per file and the name is in
  our copy; arca topics: the topic is in our copy; Met?: a later approval letter is in the library).
- `run.costUSD` is what a run paid. Summing `attempts` counts answers reused from the cache again; the review page
  now shows both.
- `test/ui/evidence-shots.mjs` screenshots a review with one evidence panel open. On 2 Dec an earlier version of it
  is the likely cause of the synthetic `ha-commitments` review being moved to trash (restored; its `state.sqlite`
  run rows were lost, run files and cache are intact). It now clicks only answer cells on a loaded review page.

- Node runs TypeScript by type stripping: no parameter properties/enums; imports use `.ts` extensions.
- System Python is 3.9 → `.venv` with `reportlab<4.3`; run Python on downloaded files with `-I`.
- `curl --data-binary` uploads > 1 MB hang here (Expect: 100-continue); use `fetch` (browser and Node are fine).
- EMA rate-limits (429): download slowly (≈ 8 s apart) with retries.
- The server must be restarted after server-side code changes (`lsof -ti tcp:5180 | xargs kill`, then `npm start`).
  UI-only changes need `npm run build` and a browser reload.
- After UI changes: `npm run build && npm run smoke` — the smoke test caught a crash the API tests could not.
- Budgets: `maxCostUSD` is accepted by `POST /api/reviews`; the CLI has no budget flag yet.
- Deleting a review (UI, or `DELETE /api/reviews/:id`) moves it and its runs to `data/trash/<id>-<time>/`; restore by
  moving the files back to `data/reviews/` and `data/runs/`. Documents stay in the library; the result cache is kept.
- Playwright WebKit lives in `~/Library/Caches/ms-playwright` (322 MB). After any UI change run `npm run ui-test` and
  look at the screenshots — jsdom smoke tests cannot catch "renders fine but clicks do nothing".

## 8. Writing style for anything a person reads (UI, templates, engine explanations)

Agreed with the user on 1 Dec 2026, based on Wikipedia's "Signs of AI writing":
- No em dashes. Use a comma, colon, full stop or parentheses. Empty cells say "Not set", "Never", "Not compared".
- No AI vocabulary: additionally, crucial, robust, enhance, highlight, valuable, ensure, seamless, showcase, leverage,
  pivotal, delve, landscape, testament, underscore, foster, "serves as", "stands as", "boasts".
- No "not X, but Y" / "Y rather than X", no reflexive lists of three, no trailing "-ing" add-ons, no curly quotes,
  sentence-case headings, bold only for real emphasis.
- Say what something does in plain words, for a regulatory analyst. No internal terms in the UI (rung, tier, chunk,
  frontier, unit, cacheKey); show human names for document types and fields (ui/labels.ts).
- The engine's explanations (src/resolve.ts, src/retrieve.ts, src/engine/cell.ts) follow the same rules. Old runs were
  rewritten with scripts/refresh-run-wording.ts (backup in data/trash/runs-before-wording-refresh-*). Never rewrite
  values, quotes or the model's own notes. The model prompt asks for plain notes without em dashes.

## API key

The key lives in `.env` (owner-only permissions, listed in .gitignore). `npm start`, `npm run eval` and
`npm run run-question` load it automatically, so start the server with plain `npm start`. Never copy the key into
this file, memory, logs or chat.

## 9. Next job: three reviews on real FDA data, one per task

The user asked for three more reviews, one for each task (CMC excipients, health authority commitments, stability),
using real data from the sources the arca.inc blog uses. Data is downloaded and ready. Nothing has been uploaded to the
app or run yet, and no money has been spent on it. Budget: **under $15 in total**, use `maxCostUSD` on every launch.

### State at handoff

- Full test suite green: `npm test` 48/48, `npm run ui-test` 31 checks, typecheck clean.
- Eval fixed: `src/cli/eval.ts` now scores only reviews with no uploaded documents (the answer key covers the synthetic
  library only; the 20-letter CRL review was being scored against it). Result: 13/14 planted findings, 414/414 citations.
- `.env` holds the key; `npm start` loads it.

### The data (`corpus/real/fda/`)

Chosen from openFDA's CRL database (`openfda-crl-all.json`, all 467 letters): complete response letters for NDAs that
FDA **later approved** (`approval_status: "Approved"`, 312 of 467), restricted to letters with several product quality
(CMC) deficiencies, so the same medicines work for all three tasks. Drugs@FDA records are in `drugsfda-records.json`,
download URLs in `source-urls.json`. Each folder holds:

| File | What it is | Library doc type |
|---|---|---|
| `crl.pdf` | every complete response letter for the application (Drugs@FDA "Other Action Letters"; some hold several cycles) | `ha-letter` |
| `approval.pdf` | FDA's approval letter (often lists postmarketing requirements and commitments) | `approval-letter` |
| `chemreview.pdf` | FDA product quality review, mostly scanned (do not upload this one) | none |
| `chemreview-searchable.pdf` | the same review with a text layer added by Apple Vision OCR (upload this one) | `assessment-report-quality` |
| `label.pdf` | the approved US prescribing information; section 11 Description lists inactive ingredients | `product-information` |

| Folder | Product | Form | Company | CRL date(s) | Approved |
|---|---|---|---|---|---|
| `205394` | Rizafilm | film | IntelGenx Corp. | 2014-01-31, 2019-03-28, 2020-03-24 | 2023-04-14 |
| `206968` | Acetaminophen | solution | InnoPharma Licensing LLC | 2015-02-27, 2016-11-15, 2018-11-09, 2020-12-22 | 2022-06-03 |
| `212782` | Bortezomib | solution | Shilpa Medicare Limited | 2020-03-10, 2023-08-01 | 2024-08-26 |
| `213593` | Konvomep | for suspension | Azurity Pharmaceuticals, Inc. | 2021-01-28 | 2022-08-30 |
| `214697` | Neffy | spray | ARS Pharmaceuticals, Inc. | 2023-09-19 | 2024-08-09 |
| `215092` | Omlonti | solution | Santen, Inc. | 2021-11-09 | 2022-09-22 |
| `215151` | Voquezna | tablet | Phathom Pharmaceuticals, Inc. | 2023-02-07 | 2023-11-01 |
| `215212` | Meropenem | powder | HQ Specialty Pharma Corporation | 2021-09-14 | 2023-07-26 |
| `215721` | Zolpidem Tartrate | capsule | Almatica Pharma, LLC | 2023-01-13 | 2023-05-09 |
| `216962` | Vyalev | solution | AbbVie Inc. | 2023-03-17, 2024-06-18 | 2024-10-16 |

Notes:
- The 212782 (bortezomib) letter file is already in the library from the 20-letter pilot. Upload dedupes by content hash
  and returns the existing docId (`duplicateOf`), which is fine, but check that its metadata matches the other three
  bortezomib files (product code, market, application number).
- FDA redacts words in these documents (blank gaps in the text). Expect some "not found" and partial answers.
- OCR: `scripts/ocr/vision_ocr.swift` (compiled to `data/bin/vision_ocr` on first use) and `scripts/ocr/ocr_pdf.py`
  (`.venv/bin/python -I scripts/ocr/ocr_pdf.py in.pdf out.pdf`). It adds invisible text only to pages with almost no
  text, so `parse_corpus.py` marks those pages as scanned text. Spot-checked: clean on tables. 214697 printed a MuPDF
  xref warning but its review is almost all native text and the output was written; open it once to confirm.

### Plan

**Step 1. Run the tests and start the server.** `npm test`, `npm run -s typecheck`, then `npm start` (background), then
`npm run ui-test`. Record the counts.

**Step 2. Upload the 40 files** (10 folders x 4, using `chemreview-searchable.pdf` not `chemreview.pdf`).
- `POST /api/uploads?filename=<name>` with the raw PDF bytes as the body. Use Node `fetch`, not curl (curl hangs on
  uploads over 1 MB here, see Gotchas). Give each file a readable name, for example `Voquezna NDA 215151 complete
  response letter.pdf`, because the filename becomes the docId and the title.
- `POST /api/uploads/process` with `{ docIds, model: "anthropic" }` proposes metadata (a few cents in total).
- **Check every proposal before confirming**, then `POST /api/uploads/confirm` with `{ items: [{ docId, fields }] }`.
  Fields that must be right, and identical across a product's four files:
  `docType` (table above), `productCode` (use the brand in capitals, for example `VOQUEZNA`; the CRL for a generic
  name like Acetaminophen should use `ACETAMINOPHEN-206968` so it cannot collide), `product`, `market: "United States"`,
  `applicationNumber: "NDA 215151"`, `submissionDate` (CRL: latest CRL date in the table; approval letter: approval
  date; review and label: approval date), `approvalStatus` (`approved` for approval letter and label).
  Watch for open item 2: the proposer can map a new product onto a known library product. Correct it.
- Confirm re-parses the library once. Check with `/api/docs` that all 40 (or 39 plus the existing bortezomib letter)
  are there with `parseStatus` ok and the review PDFs show `ocr: true`.

**Step 3. Engine change for "Met?"** (open item 1, the minimal version). Today `compareTo: { from: "related" }` takes
one `docType` and has no time filter, so "Met?" on real letters can only look for our own submissions, which are never
public. That is why the 20-letter pilot said "cannot determine" on all 306 rows.
- `schema/types.ts`: add two optional fields to the `related` selector: `alsoDocTypes?: string[]` and
  `filedAfter?: true` ("only documents dated after the row's own document"). Keep `docType` as the main type so
  labels and `noun()` keep working.
- `src/resolve.ts` `resolveRelated`: build `pool` from `docType` plus `alsoDocTypes`; when `filedAfter`, keep only
  docs with `submissionDate > filing.submissionDate` and say so in the text ("filed after this letter (7 Feb 2023)").
  `what` should read "submission or approval letter". Rung 3 picks the most recent qualifying document, which for
  these products is the approval letter. Missing text: "No submission or approval letter for this product dated after
  7 Feb 2023 is in the library."
- Validation of the new fields wherever templates are validated (`src/catalog.ts` or the schema check), and the cacheKey
  already includes the full question JSON, so no cache bump needed. If validation rules change, bump `ENGINE_VERSION`.
- Tests in `test/engine.test.ts`: pool includes the extra type; a document dated before the letter is excluded;
  missing-text wording. Keep all existing tests green.
- Template `ha-commitments` becomes **v4**: "Met?" gets `alsoDocTypes: ["approval-letter"]`, `filedAfter: true`, and
  its `ask` explains how to read an approval letter: an approval after the CRL means FDA accepted the resubmission as
  resolving the deficiencies, unless the item reappears in the approval letter as a postmarketing requirement or
  commitment (then "partially met"). Keep `onMissing: "cannot determine"`. Existing reviews keep their frozen v2/v3.
- Show a test of the reasoning to the user in the final report; it is an inference from FDA's action, not proof that
  each item was fixed, and the wording in the cell must say that.

**Step 4. Generalise the two test templates** so they fit FDA documents as well as EMA ones (bump each version):
- `cmc-excipients-eu-epar-test`: rename to "Assessment reports: excipients (test)". The `vsPI` question mentions SmPC
  section 6.1; reword to "the product information list of excipients (EU SmPC section 6.1, or US prescribing
  information section 11 Description)". Description: plain, no em dashes (section 8).
- `stability-eu-epar-test`: rename to "Assessment reports: stability (test)". Consider splitting "commitment" into
  "post-approval commitment" and "approved shelf life and storage" (open item 4); cheap and clearer.

**Step 5. Launch the three reviews** with `POST /api/reviews` (`model: "anthropic"`, `documents: { from: "upload",
docIds }`, `uploaded: docIds`, `maxCostUSD`):

| Review name | Template | Documents | Cap |
|---|---|---|---|
| FDA approvals: excipients in 10 medicines | assessment reports: excipients | 10 reviews (+ 10 labels in the library, found by the comparison) | $7 |
| FDA approvals: what happened to 10 complete response letters | `ha-commitments` v4 | 10 CRLs (+ 10 approval letters, found by the comparison) | $6 |
| FDA approvals: stability in 10 medicines | assessment reports: stability | 10 reviews | $3 |

Only the row documents go in `docIds`; the compared documents (labels, approval letters) are found in the library by
`sameProduct`. Check `/api/preflight` first if it reports cost. If a run stops at its cap, resume with
`npm run run-question -- --resume <runId>` only after telling the user the spend so far.

**Step 6. Check the output before reporting.** For each review: rows built, not found, unverified, flagged; read 3 to
5 evidence panels per review and compare with the PDF. Things to watch: excipient lists picked up from the review's
redacted tables; "Met?" reasoning on multi-cycle letters (205394, 206968 have 3 to 4 CRLs in one file); stability
timepoints read from OCR tables.

**Step 7. Tests again, screenshots, report.** `npm test`, `npm run ui-test`, `npm run eval` (the new reviews must not
appear in it), screenshots of the three review pages with one evidence panel open each, and a short report to the
user: what each review found, cost per review, what the "Met?" answers rest on, and anything that looked wrong.
Update section 5 of this file with the three new runs.

## 2 Dec 2026: brief-size reviews

Three reviews at the brief's sizes, all on real documents:
- HA letter commitments: 120 FDA complete response letters (32 from before + 88 from openFDA, chosen newest first, one per application, 44 later approved and 44 not; `corpus/real/crl-120/`, 59 with scanned pages read by OCR). 1,912 commitment rows, $37.91.
- CMC sections: 40 quality assessment reports (24 from before + 16 EMA EPARs fetched by `scripts/real/fetch_epars.py`, cut by `scripts/real/extract_epar.py`, which reproduces 4 of 5 earlier extracts exactly). 345 rows, $2.14.
- Stability protocols: 15 reports (9 FDA, 6 EMA). All answers came from the cache, $0.
Added through the app's own upload flow: `scripts/real-register-letters.mjs`, `scripts/real-register-epars.mjs`; launched with `scripts/real-launch.mjs`.
Scorer fixes: owner key ignores addressees openFDA redacted and trailing full stops; the excipient key finder anchors on "List of excipients" (Wegovy had a stray "6.1"). Eval now scores every review in data/reviews.
Later the same day: the CMC and stability columns now use the brief's wording, and stability has only the brief's six questions (shelf life column dropped). Both were rerun as "CMC: excipient grade, justification, guidance, spec check across 40 sections" ($31.63: a column's name is part of the prompt, so the rename missed the cache) and "Stability: 6 questions across 15 protocols" ($0.96). The letters review was renamed "HA letters: commitment, due date, met, owner across 120 letters". The stability check now scores the storage column: "study storage fits the label's storage" (12 of 15).
Then: "Past due date" no longer counts letter items whose due date is the letter's own resubmission deadline (`rowDateSettled` in src/summary.ts); that deadline is counted once per letter. Letters review: 48 -> 7 overdue items, 59 letters past their resubmission deadline. Clean-copy test passed (212 docs parse in about 90 s, 75 tests, eval numbers and all 9,761 citations reproduce, app runs without a key). New: `scripts/verify-citations.ts`.
