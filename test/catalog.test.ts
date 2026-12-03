import assert from "node:assert/strict";
import { test } from "node:test";
import { documentsForLaunch, instance, loadInstances, loadTemplates, toReview, validateTemplate } from "../src/catalog.ts";
import { Index } from "../src/db.ts";
import { MockModel } from "../src/model/mock.ts";
import { summarize } from "../src/summary.ts";
import type { RunResult } from "../src/engine/run.ts";

const templates = loadTemplates();
const byId = (id: string) => templates.find((t) => t.id === id)!;

test("the three tasks are built-in templates, loaded from config files", () => {
  // The app's ready-made cards run on the real library; the synthetic-library versions live in fixtures/templates.
  assert.deepEqual(loadTemplates("templates").filter((t) => t.builtIn).map((t) => t.id).sort(),
    ["cmc-excipients-eu-epar-test", "ha-commitments", "stability-eu-epar-test"]);
  for (const t of templates) assert.deepEqual(validateTemplate(t), []);
});

test("a launch: dropped protocols become bundle anchors; other templates take the dropped list", () => {
  const files = [{ docId: "P1", docType: "protocol" }, { docId: "A1", docType: "amendment" }];
  const st = documentsForLaunch(byId("stability-protocols"), files);
  assert.equal(st.from, "bundle");
  assert.deepEqual((st as { anchors: string[] }).anchors, ["P1"]);
  // HA takes only letters as rows; other dropped documents stay in the library as reference.
  const mixed = [{ docId: "L1", docType: "ha-letter" }, { docId: "R1", docType: "submission" }];
  assert.deepEqual(documentsForLaunch(byId("ha-commitments"), mixed), { from: "upload", docIds: ["L1"] });
});

test("a review keeps a frozen copy of its template", () => {
  const i = instance("cmc-excipient-grade")!;
  const r = toReview(i);
  assert.equal(r.id, i.id);
  assert.deepEqual(r.questions, i.template.questions);
  assert.ok(loadInstances().length >= 3);
});

test("template validation: anchorType only on bundle templates; description required", () => {
  const t = { ...byId("ha-commitments"), description: "", inputs: { anchorType: "protocol" } };
  const e = validateTemplate(t);
  assert.ok(e.some((x) => /needs a description/.test(x)));
  assert.ok(e.some((x) => /anchorType only applies to a bundle/.test(x)));
});

test("mock metadata proposal reads type, product, application and IDs from the text", async () => {
  const ix = new Index();
  const products = [{ code: "ZPR", name: "Ziprenol 25 mg film-coated tablets", applications: ["NDA 215902"], markets: ["United States"] }];
  const r = await new MockModel().proposeMetadata({ filename: "x.pdf", docTypes: [], products,
    text: "Protocol Amendment 1 to STP-ZPR-006 — Ziprenol 25 mg film-coated tablets\nStudy number STB-26-044\nEffective date 2026-11-18" });
  assert.deepEqual([r.fields?.docType, r.fields?.productCode, r.fields?.protocolNo, r.fields?.studyNo, r.fields?.submissionDate],
    ["amendment", "ZPR", "STP-ZPR-006", "STB-26-044", "2026-11-18"]);
  const letter = await new MockModel().proposeMetadata({ filename: "y.pdf", docTypes: [], products,
    text: ix.chunks("HA-L02", "1.0").map((c) => c.text).join("\n") });
  assert.equal(letter.fields?.docType, "ha-letter");
  assert.equal(letter.fields?.market, "United States");
});

test("summary: not met is flagged for commitments; overdue is counted from the date, not stored", () => {
  const i = instance("ha-commitments")!;
  const r = toReview(i);
  const cell = (v: unknown, status = "ok") => ({ value: v, status, citations: [], tier: "small", tokensUsed: 0 }) as never;
  const run = { rows: [{ rowId: "L1", unitId: "L1" }], splitCells: {}, cells: { L1: {
    commitment: cell({ text: "x" }), due: cell({ date: "2026-01-01" }), met: cell({ choice: "not met" }), owner: cell(null, "not_found") } } } as unknown as RunResult;
  const s = summarize(r, run, "2026-12-01");
  assert.equal(s.flagged, 1);
  assert.equal(s.overdue, 1);
  assert.equal(s.notFound, 1);
  // The same past date on a row whose commitment was met is history, not overdue.
  (run.cells as Record<string, Record<string, unknown>>).L1.met = cell({ choice: "met" });
  assert.equal(summarize(r, run, "2026-12-01").overdue, 0);
  // Partially met or cannot determine leave it open.
  (run.cells as Record<string, Record<string, unknown>>).L1.met = cell({ choice: "cannot determine" });
  assert.equal(summarize(r, run, "2026-12-01").overdue, 1);
});
