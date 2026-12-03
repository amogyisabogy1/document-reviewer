import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { loadReviews } from "../src/catalog.ts";
import { Index } from "../src/db.ts";
import { runReview } from "../src/engine/run.ts";
import { Store } from "../src/engine/store.ts";
import { MockModel } from "../src/model/mock.ts";
import type { ModelRequest, ModelResult } from "../src/model/types.ts";

const index = new Index();
const cmc = loadReviews().find((r) => r.id === "cmc-excipient-grade")!;
const only = (u: { unitId: string }) => u.unitId === "TLV-US-P4-0001";
const DB = "data/test-state.sqlite";

/** A model that kills the process-equivalent (throws) after N calls. */
class Crashing extends MockModel {
  n = 0;
  limit: number;
  constructor(limit: number) { super(); this.limit = limit; }
  override async answer(req: ModelRequest): Promise<ModelResult> {
    if (++this.n > this.limit) throw new Error("simulated crash");
    return super.answer(req);
  }
}

test("a crashed run resumes: finished cells come from the cache, only the rest call the model", async () => {
  rmSync(DB, { force: true }); rmSync(DB + "-wal", { force: true }); rmSync(DB + "-shm", { force: true });
  const store = new Store(DB);
  const crash = new Crashing(10);
  await assert.rejects(runReview({ review: cmc, index, model: crash, store, unitFilter: only, concurrency: 1 }), /simulated crash/);
  const [h] = store.unfinished();
  assert.equal(store.run(h.runId)!.status, "failed");
  const doneBefore = store.jobs(h.runId).filter((j) => j.status === "done").length;
  assert.ok(doneBefore >= 5, `some work finished before the crash (${doneBefore})`);

  const healthy = new MockModel();
  const run = await runReview({ review: h.review, index, model: healthy, store, unitFilter: only, runId: h.runId, concurrency: 1 });
  assert.equal(store.run(h.runId)!.status, "done");
  const cells = Object.values(run.cells).flatMap((r) => Object.values(r)).length + Object.keys(run.splitCells).length;
  assert.ok(run.cachedCells.length >= doneBefore - 1, "finished cells were not recomputed");
  assert.ok(healthy.calls.length < cells, "resume did less work than a fresh run");

  // A second, fresh run of the same thing costs nothing: every cell is cached.
  const again = new MockModel();
  const r2 = await runReview({ review: cmc, index, model: again, store, unitFilter: only });
  assert.equal(again.calls.length, 0);
  assert.equal(r2.cachedCells.length, cells);
});

test("routing all-frontier gives every cell the frontier tier and a different cache key", async () => {
  const store = new Store(DB);
  const m = new MockModel();
  const run = await runReview({ review: cmc, index, model: m, store, unitFilter: only, routing: "all-frontier", questionIds: ["grade"] });
  assert.ok(Object.values(run.cells).every((r) => r.grade.tier === "frontier"));
  assert.ok(m.calls.length > 0, "not served from the tiered cache");
});
