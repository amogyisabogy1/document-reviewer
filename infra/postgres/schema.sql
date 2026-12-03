-- Postgres schema for the production path. SCAFFOLDING: not wired into the app yet.
-- It mirrors the two SQLite files the app uses today, table for table:
--   data/index.sqlite  (schema/index.sql)       -> documents, doc_text, pages, chunks, words, parse_failures, ectd_leaves
--   data/state.sqlite  (src/engine/store.ts)    -> runs, jobs, cache
-- Differences from SQLite, all deliberate:
--   * JSON arrays are jsonb, dates are date/timestamptz, 0/1 flags are boolean.
--   * Full-text search is a generated tsvector + GIN index instead of FTS5 (ts_rank_cd, not BM25; see README).
--   * jobs gain lease columns so many workers on many machines can share one queue (FOR UPDATE SKIP LOCKED).
-- Column names are snake_case; the TypeScript types keep camelCase (docId -> doc_id).

-- ───────────── documents and their parsed text ─────────────

CREATE TABLE documents (
  doc_id               text NOT NULL,
  doc_version          text NOT NULL,
  content_hash         text NOT NULL UNIQUE,          -- sha256 of the file; dedupe key
  title                text,
  product              text,
  product_code         text,
  application_number   text,
  market               text,
  doc_type             text NOT NULL,
  section              text,
  sequence             text,
  submission_date      date,
  approval_status      text,
  status               text,
  ectd_operation       text CHECK (ectd_operation IN ('new','replace','append','delete')),
  leaf_id              text,
  modifies_leaf_id     text,
  protocol_no          text,
  study_no             text,
  references_sequences jsonb NOT NULL DEFAULT '[]',
  paths                jsonb NOT NULL DEFAULT '[]',     -- object-store keys; >1 = deduped copies
  page_count           integer NOT NULL,
  ocr                  boolean NOT NULL DEFAULT false,
  ocr_pages            jsonb NOT NULL DEFAULT '[]',
  parse_status         text NOT NULL CHECK (parse_status IN ('ok','failed')),
  parse_error          text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (doc_id, doc_version)
);
-- The filters the engine uses: same-product lookups, related selectors, search launches.
CREATE INDEX documents_product ON documents (product_code, market, doc_type);
CREATE INDEX documents_application ON documents (application_number, sequence);
CREATE INDEX documents_protocol ON documents (protocol_no);

CREATE TABLE doc_text (
  doc_id      text NOT NULL,
  doc_version text NOT NULL,
  text        text NOT NULL,                            -- pages joined with \f; all offsets point into this
  PRIMARY KEY (doc_id, doc_version),
  FOREIGN KEY (doc_id, doc_version) REFERENCES documents ON DELETE CASCADE
);

CREATE TABLE pages (
  doc_id      text NOT NULL,
  doc_version text NOT NULL,
  page        integer NOT NULL,
  char_start  integer NOT NULL,
  char_end    integer NOT NULL,
  image_key   text NOT NULL,                            -- object-store key of the rendered page (was a local path)
  width       real NOT NULL,
  height      real NOT NULL,
  text_source text NOT NULL CHECK (text_source IN ('native','ocr','none')),
  PRIMARY KEY (doc_id, doc_version, page),
  FOREIGN KEY (doc_id, doc_version) REFERENCES documents ON DELETE CASCADE
);

CREATE TABLE chunks (
  id          text PRIMARY KEY,                         -- e.g. TLV-US-P4-0001@1.0#p2.c3 (stable: citations point at it)
  doc_id      text NOT NULL,
  doc_version text NOT NULL,
  page        integer NOT NULL,
  char_start  integer NOT NULL,
  char_end    integer NOT NULL,
  text        text NOT NULL,
  bbox        jsonb,                                    -- [x0,y0,x1,y1], PDF points, top-left origin
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED,
  FOREIGN KEY (doc_id, doc_version) REFERENCES documents ON DELETE CASCADE
);
CREATE INDEX chunks_doc ON chunks (doc_id, doc_version, page);
CREATE INDEX chunks_tsv ON chunks USING gin (tsv);

CREATE TABLE words (
  doc_id      text NOT NULL,
  doc_version text NOT NULL,
  page        integer NOT NULL,
  idx         integer NOT NULL,
  text        text NOT NULL,
  char_start  integer NOT NULL,
  char_end    integer NOT NULL,
  x0 real NOT NULL, y0 real NOT NULL, x1 real NOT NULL, y1 real NOT NULL,
  PRIMARY KEY (doc_id, doc_version, page, idx),
  FOREIGN KEY (doc_id, doc_version) REFERENCES documents ON DELETE CASCADE
);
CREATE INDEX words_span ON words (doc_id, doc_version, char_start);

CREATE TABLE parse_failures (
  path         text PRIMARY KEY,
  content_hash text,
  doc_id       text,
  error        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ectd_leaves (
  application_number text NOT NULL,
  sequence           text NOT NULL,
  leaf_id            text NOT NULL,
  operation          text NOT NULL CHECK (operation IN ('new','replace','append','delete')),
  modified_leaf_id   text,
  section            text,
  title              text,
  href               text,
  PRIMARY KEY (application_number, sequence, leaf_id)
);

-- ───────────── runs, one job per answer, result cache ─────────────

CREATE TABLE runs (
  run_id      text PRIMARY KEY,
  review_id   text NOT NULL,
  model       text NOT NULL,
  routing     text NOT NULL,
  status      text NOT NULL CHECK (status IN ('running','done','failed','stopped')),
  max_cost_usd numeric(10,2),                           -- budget stop (maxCostUSD)
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  review      jsonb NOT NULL                            -- the frozen review the run executes
);
CREATE INDEX runs_review ON runs (review_id, started_at DESC);

-- One row per (row, question). Workers claim pending rows with a lease (see queries.sql). A worker that dies
-- stops renewing its lease; once lease_expires_at passes, another worker may claim the job. claimed_by fences
-- late writes: a worker can only finish a job it still holds.
CREATE TABLE jobs (
  run_id           text NOT NULL REFERENCES runs ON DELETE CASCADE,
  row_id           text NOT NULL,
  question_id      text NOT NULL,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
  attempts         integer NOT NULL DEFAULT 0,
  failure_kind     text CHECK (failure_kind IN ('retrieval','model','verification','absent')),
  cache_key        text NOT NULL,
  from_cache       boolean NOT NULL DEFAULT false,
  priority         integer NOT NULL DEFAULT 0,          -- higher first; e.g. interactive runs above batch runs
  not_before       timestamptz,                         -- backoff after a rate-limit or transient error
  claimed_by       text,                                -- worker id holding the lease
  lease_expires_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, row_id, question_id)
);
-- Only the claimable rows are indexed, so the queue scan stays small however many finished jobs pile up.
CREATE INDEX jobs_claimable ON jobs (priority DESC, created_at) WHERE status IN ('pending','running');
CREATE INDEX jobs_run_status ON jobs (run_id, status);

-- Finished cells by cache key (documents + content hashes, row, full question, compared documents, model,
-- routing, engine version). Shared by every run and every worker: an answer is computed once.
CREATE TABLE cache (
  cache_key  text PRIMARY KEY,
  cell       jsonb NOT NULL,
  attempts   jsonb NOT NULL,                            -- every model attempt, for audit and cost
  created_at timestamptz NOT NULL DEFAULT now()
);
