-- The queries a worker would run against schema.sql. SCAFFOLDING: written for the Postgres path, not used yet.
-- $n are bind parameters.

-- 1. Claim up to $2 jobs for worker $1. SKIP LOCKED lets many workers poll at once without blocking or
--    double-claiming. Expired leases (a worker that died mid-job) are claimable again.
WITH next AS (
  SELECT run_id, row_id, question_id
  FROM jobs
  WHERE (status = 'pending' AND (not_before IS NULL OR not_before <= now()))
     OR (status = 'running' AND lease_expires_at < now())
  ORDER BY priority DESC, created_at
  LIMIT $2
  FOR UPDATE SKIP LOCKED
)
UPDATE jobs AS j
SET status = 'running', claimed_by = $1, lease_expires_at = now() + interval '2 minutes',
    attempts = j.attempts + 1, updated_at = now()
FROM next
WHERE (j.run_id, j.row_id, j.question_id) = (next.run_id, next.row_id, next.question_id)
RETURNING j.run_id, j.row_id, j.question_id, j.cache_key, j.attempts;

-- 2. Renew the lease while a long model call is in flight (every ~30 s).
UPDATE jobs SET lease_expires_at = now() + interval '2 minutes', updated_at = now()
WHERE run_id = $1 AND row_id = $2 AND question_id = $3 AND claimed_by = $4 AND status = 'running';

-- 3. Before calling the model: is the answer already cached? (Another run may have computed it.)
SELECT cell, attempts FROM cache WHERE cache_key = $1;

-- 4. Finish: store the cell (first writer wins), then close the job only if this worker still holds it.
INSERT INTO cache (cache_key, cell, attempts) VALUES ($1, $2, $3) ON CONFLICT (cache_key) DO NOTHING;
UPDATE jobs SET status = 'done', failure_kind = $5, from_cache = $6, claimed_by = NULL, lease_expires_at = NULL, updated_at = now()
WHERE run_id = $1 AND row_id = $2 AND question_id = $3 AND claimed_by = $4;

-- 5. Rate-limited or transient error: give the job back with a delay instead of failing it.
UPDATE jobs SET status = 'pending', not_before = now() + make_interval(secs => $5), claimed_by = NULL,
    lease_expires_at = NULL, updated_at = now()
WHERE run_id = $1 AND row_id = $2 AND question_id = $3 AND claimed_by = $4;

-- 6. Run progress for the UI.
SELECT status, count(*) FROM jobs WHERE run_id = $1 GROUP BY status;

-- 7. Retrieval, replacing the FTS5 BM25 query in src/db.ts: keyword search inside the documents of one row.
SELECT c.id, c.doc_id, c.doc_version, c.page, c.char_start, c.char_end, c.text, ts_rank_cd(c.tsv, q) AS rank
FROM chunks AS c, websearch_to_tsquery('english', $1) AS q
WHERE c.tsv @@ q AND (c.doc_id, c.doc_version) IN (SELECT doc_id, doc_version FROM jsonb_to_recordset($2::jsonb) AS d(doc_id text, doc_version text))
ORDER BY rank DESC
LIMIT 15;
