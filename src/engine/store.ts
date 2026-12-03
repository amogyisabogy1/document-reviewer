// Durable execution. Every cell is a CellJob row; every finished cell is cached on its cacheKey.
// A run that dies part-way is resumed by running it again with the same runId: finished cells come
// back from the cache (no model call, no tokens), unfinished ones run. API failures are not cached,
// so they are retried on resume.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Cell, CellJob, Review } from "../../schema/types.ts";
import type { AttemptLog } from "./cell.ts";

// tiered: comparisons on the frontier model, everything else small (the original rule).
// risk: small by default; frontier for high-stakes questions and for comparisons whose sources are scanned,
//       redacted or span several documents. all-small / all-frontier exist for the eval.
export type Routing = "tiered" | "risk" | "all-small" | "all-frontier";
// Default for new runs since 1 Dec 2026. On the synthetic eval the fast model matched the frontier model on 59/59
// comparisons (95% interval 94% to 100%); scanned, redacted and high-stakes work still goes to the frontier model.
export const DEFAULT_ROUTING: Routing = "risk";
export type RunHeader = { runId: string; reviewId: string; model: string; routing: Routing; status: string;
  startedAt: string; finishedAt: string | null; review: Review };

export class Store {
  readonly db: DatabaseSync;
  constructor(path = "data/state.sqlite") {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    // Several processes (server, CLI runs, eval) share this file: wait for locks instead of failing.
    this.db.exec(`
      PRAGMA busy_timeout = 30000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS runs (
        runId TEXT PRIMARY KEY, reviewId TEXT NOT NULL, model TEXT NOT NULL, routing TEXT NOT NULL,
        status TEXT NOT NULL, startedAt TEXT NOT NULL, finishedAt TEXT, review TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (
        runId TEXT NOT NULL, rowId TEXT NOT NULL, questionId TEXT NOT NULL,
        status TEXT NOT NULL, attempts INTEGER NOT NULL, failureKind TEXT, cacheKey TEXT NOT NULL,
        fromCache INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL,
        PRIMARY KEY (runId, rowId, questionId));
      CREATE TABLE IF NOT EXISTS cache (
        cacheKey TEXT PRIMARY KEY, cell TEXT NOT NULL, attempts TEXT NOT NULL, createdAt TEXT NOT NULL);
    `);
  }

  startRun(h: Omit<RunHeader, "status" | "finishedAt">) {
    this.db.prepare(`INSERT INTO runs VALUES (?,?,?,?,'running',?,NULL,?)
      ON CONFLICT(runId) DO UPDATE SET status = 'running', finishedAt = NULL`)
      .run(h.runId, h.reviewId, h.model, h.routing, h.startedAt, JSON.stringify(h.review));
  }
  finishRun(runId: string, status: "done" | "failed") {
    this.db.prepare("UPDATE runs SET status = ?, finishedAt = ? WHERE runId = ?").run(status, new Date().toISOString(), runId);
  }
  run(runId: string): RunHeader | undefined {
    const r = this.db.prepare("SELECT * FROM runs WHERE runId = ?").get(runId) as Record<string, string> | undefined;
    return r ? { ...(r as unknown as RunHeader), review: JSON.parse(r.review) } : undefined;
  }
  unfinished(): RunHeader[] {
    return (this.db.prepare("SELECT runId FROM runs WHERE status != 'done'").all() as { runId: string }[]).map((r) => this.run(r.runId)!);
  }

  /** Forget a review's run headers and jobs. The result cache stays: it is keyed on content and reusable. */
  deleteReview(reviewId: string): number {
    const ids = (this.db.prepare("SELECT runId FROM runs WHERE reviewId = ?").all(reviewId) as { runId: string }[]).map((r) => r.runId);
    for (const id of ids) this.db.prepare("DELETE FROM jobs WHERE runId = ?").run(id);
    this.db.prepare("DELETE FROM runs WHERE reviewId = ?").run(reviewId);
    return ids.length;
  }

  job(j: CellJob, fromCache = false) {
    this.db.prepare(`INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(runId, rowId, questionId) DO UPDATE SET status = excluded.status, attempts = excluded.attempts,
        failureKind = excluded.failureKind, cacheKey = excluded.cacheKey, fromCache = excluded.fromCache, updatedAt = excluded.updatedAt`)
      .run(j.runId, j.rowId, j.questionId, j.status, j.attempts, j.failureKind ?? null, j.cacheKey, fromCache ? 1 : 0, new Date().toISOString());
  }
  jobs(runId: string): (CellJob & { fromCache: number })[] {
    return this.db.prepare("SELECT * FROM jobs WHERE runId = ?").all(runId) as unknown as (CellJob & { fromCache: number })[];
  }

  cached(key: string): { cell: Cell; attempts: AttemptLog[] } | undefined {
    const r = this.db.prepare("SELECT cell, attempts FROM cache WHERE cacheKey = ?").get(key) as { cell: string; attempts: string } | undefined;
    return r ? { cell: JSON.parse(r.cell), attempts: JSON.parse(r.attempts) } : undefined;
  }
  put(key: string, cell: Cell, attempts: AttemptLog[]) {
    this.db.prepare("INSERT OR REPLACE INTO cache VALUES (?,?,?,?)").run(key, JSON.stringify(cell), JSON.stringify(attempts), new Date().toISOString());
  }
}
