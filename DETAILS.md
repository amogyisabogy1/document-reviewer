# Details: bulk document review for regulatory affairs

One generic review engine. Each task is a template JSON file in `templates/`; launched reviews live in `data/reviews/`. There is no per-review code. One-page summary for the walkthrough: `SUMMARY.md`. `HANDOFF.md` is the development log (historical).

## Run it

```sh
npm ci && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt   # Node 22.18+, Python 3.9+
.venv/bin/python -I scripts/parse_corpus.py     # the app's library: real documents in corpus/uploads -> data/index.sqlite
npm run build && npm start                      # UI + API on http://127.0.0.1:5180

# test library (synthetic, planted answers), used only by npm test and the first half of npm run eval
# .venv/bin/python scripts/gen_corpus.py        # only to regenerate fixtures/corpus (it ships generated)
npm run fixtures                                # -> data/fixtures-index.sqlite (one FAILED line is a planted corrupt PDF)
npm test && npm run eval
```

The finished reviews and their runs ship in `data/reviews` and `data/runs`, so every answer and its evidence can be
checked without an API key. Setup takes about two minutes, most of it parsing 212 PDFs (it renders page images for
the source viewer). The parse is deterministic: a fresh build gives the same chunk IDs and offsets, so the shipped
citations line up. The answer cache (`data/state.sqlite`) does not ship, so "Run again" with a key on a new machine
pays for every answer again (about $38 for the 120-letter review).

The app shows only real documents and reviews. The synthetic library and its three sample reviews live in
`fixtures/` and never appear in the app. `corpus/real/` holds the outside answer-key sources and is never parsed
into the library, so a review cannot read its own answer key.

To run Claude, copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY` (or export it in the shell before
`npm start`). `.env` is gitignored. Without a key the UI runs an offline test model.

Scanned uploads are OCR'd first (Apple Vision, macOS; `scripts/ocr/ocr_pdf.py`): pages with almost no text under a full-page image get an invisible text layer, other pages are untouched. Uploads are then parsed incrementally (`parse_corpus.py --incremental`): only new files are parsed and confirmed metadata
is written in place; `test/incremental.test.ts` checks the result equals a full rebuild. Run the script without the
flag for a full rebuild after any parser change.

Speed settings (environment of `npm start`): `RA_MAX_CALLS` (Claude calls in flight across all reviews, default 64),
`RA_HEDGE_SMALL_MS` / `RA_HEDGE_FRONTIER_MS` (send a duplicate of a call still running after this long, default 5000
and 12000; 0 turns it off). Timing scripts: `scripts/bench/speed.ts` and `scripts/bench/tail.ts`.

## Postgres (scaffolding)

Not needed to run anything. `docker-compose.yml` and `infra/postgres/` show the production schema and the queries
workers would use; see `infra/postgres/README.md`.

## Command line

```sh
npm run run-question -- <reviewId> <questionId|all> [--model mock|anthropic] [--routing tiered|all-frontier]
npm run run-question -- --resume <runId>        # finish an interrupted run; finished cells come from the cache
npm run eval -- [--runs id,id,id] [--model anthropic|mock]
npm test
```

`npm run eval` has two parts. The first scores the sample reviews in `fixtures/reviews` against `fixtures/corpus/ground_truth.json`. The second
scores every review on real documents against outside answer keys in `corpus/real/answer-key.json`, built by
`.venv/bin/python -I scripts/compile_real_keys.py` from DailyMed, EU SmPCs, openFDA, the FDA PMR/PMC database and
arca.inc (sources in `corpus/real/TEST-DATA-SOURCES.md`). Add `--misses` to list every miss. The outside keys check
excipient lists, label comparisons, study storage vs label storage, "Met?", owner, PMR/PMC due dates and request coverage; the
other questions have no public key and need hand labels.

## Where things are

| | |
|---|---|
| `schema/types.ts` | Data model (spec types verbatim, plus marked extensions) |
| `templates/*.json` | The tasks (built-in and custom). Use **Templates** in the UI to add one |
| `data/reviews/*.json` | Launched reviews (all on real documents), each with a frozen copy of its template |
| `fixtures/` | Synthetic test library, its sample reviews, their runs, and the CMC-vs-spec and stability-protocol templates written for it (tests and eval only) |
| `scripts/` | Parser, OCR, synthetic corpus generator; `scripts/real/` and `scripts/real-*.mjs` fetch, cut, register and launch the real-data reviews; `verify-citations.ts` re-checks every shipped citation |
| `src/verify.ts` | Citation verification (exact, then difflib ratio >= 0.95) |
| `src/resolve.ts` | "Current document" resolution ladder (eCTD lifecycle replay first) |
| `src/engine/` | Cell runner, review runner, durable job store + result cache |
| `src/model/` | One model interface: Claude (Haiku 5.5 small, Opus 5.5 frontier) and a deterministic mock |
| `src/eval/` | Scoring: synthetic ground truth (`score.ts`) and outside keys for real data (`real.ts`) |
| `ui/` | Blueprint 5 UI: reviews, builder, results grid + evidence, source viewer |
