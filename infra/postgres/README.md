# Postgres (production path, scaffolding)

**Status: not wired into the app.** The demo runs on SQLite (`data/index.sqlite`, `data/state.sqlite`) and needs
nothing from this folder. These files show where the data goes when the engine moves to many workers on many
machines. Every statement was checked with the PostgreSQL 16 parser (`libpg-query`); none has been run against a
live database yet.

| File | What it is |
|---|---|
| `schema.sql` | The same tables as today's two SQLite files, in Postgres types, plus lease columns on `jobs` |
| `queries.sql` | What a worker runs: claim jobs, renew the lease, check the cache, finish, back off, report progress, search |
| `../../docker-compose.yml` | Postgres 16 with `schema.sql` applied on first start: `docker compose up -d` |

## How it maps to the code today

| Today (SQLite) | Postgres | Why it changes |
|---|---|---|
| `jobs` rows, run in-process by `src/engine/run.ts` (64 cells per run, under one process-wide cap of `RA_MAX_CALLS` Claude calls) | same rows plus `claimed_by`, `lease_expires_at`, `not_before`, `priority` | Any number of worker processes claim work with `FOR UPDATE SKIP LOCKED`; a dead worker's lease expires and the job is picked up again |
| `cache` keyed on `cacheKey` | same, `jsonb` | Already the dedupe point: a cell is answered once across all runs and workers (`ON CONFLICT DO NOTHING`) |
| `runs.review` JSON | `jsonb` | Unchanged: a run executes the frozen review it started with |
| FTS5 + `bm25()` over `chunks` | generated `tsvector` + GIN index, `ts_rank_cd` | Built in, no extra service. `ts_rank_cd` is not BM25, so retrieval quality must be re-checked with `npm run eval`. At 500k+ documents, add pgvector for hybrid search or move search to OpenSearch |
| `pages.imagePath` (local disk) | `pages.image_key` (object store) | Page images and PDFs move to S3 or equivalent; the database keeps keys only |
| Re-parse of the whole library on upload | (unchanged here) | Parsing becomes its own job type on the same queue, one document at a time |

## Not here yet (deliberately)

- A `Store` implementation that talks to this schema. The engine reaches job state only through `job()`, `cached()`,
  `put()`, `startRun()` and `finishRun()`. Those calls are synchronous today (SQLite), so the change is `Store` becoming
  an async interface with two implementations, plus `await` at the few call sites in `src/engine/cell.ts` and `run.ts`.
- The worker process and the shared rate limiter for model calls.
- Migrations tooling. One schema file is enough until the first change.
