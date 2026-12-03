// The template builder works out inputs (document types, grouping, required details) from the questions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadTemplates, validateTemplate } from "../src/catalog.ts";
import { libraryCounts, normalise, relatedTypes } from "../ui/templateShape.ts";
import type { DocumentMeta, Template } from "../schema/types.ts";

const templates = loadTemplates();
const byId = (id: string) => structuredClone(templates.find((t) => t.id === id)!);

test("built-in templates stay valid and keep their grouping when worked out from their questions", () => {
  for (const t of templates) assert.deepEqual(validateTemplate(normalise(t)), [], t.id);
  const st = normalise(byId("stability-protocols"));
  assert.deepEqual(st.inputs?.accepts, ["protocol", "amendment", "deviation", "study-report", "approval-letter"]);
  assert.deepEqual((st.defaultDocuments as { matchOn: unknown }).matchOn, byId("stability-protocols").defaultDocuments!.from === "bundle"
    ? (byId("stability-protocols").defaultDocuments as { matchOn: unknown }).matchOn : null);
  assert.deepEqual(st.inputs?.requires, ["protocolNo", "productCode"]);
});

test("a type nobody reads drops out of the group; a newly read type joins with the shared fields", () => {
  const t = byId("stability-protocols");
  t.questions = t.questions.filter((q) => q.id !== "commitment");            // nothing reads approval letters now
  t.questions[0].reads = ["protocol", "amendment", "spec"];                  // something now reads specifications
  const n = normalise(t);
  assert.deepEqual(relatedTypes(t).sort(), ["amendment", "deviation", "spec", "study-report"]);
  const m = (n.defaultDocuments as { matchOn: Record<string, string[]> }).matchOn;
  assert.equal(m["approval-letter"], undefined);
  assert.deepEqual(m.spec, ["protocolNo"]);
  assert.ok(!n.inputs?.requires?.includes("productCode"));
});

test("comparisons decide which details are required; nothing else is asked for", () => {
  const ha = normalise(byId("ha-commitments"));                              // same product, same market
  assert.deepEqual(ha.inputs, { accepts: ["ha-letter"], requires: ["productCode", "market"] });
  const cmc = normalise(byId("cmc-excipient-grade"));                        // same product, market fixed to US
  assert.deepEqual(cmc.inputs, { accepts: ["ectd-module-3"], requires: ["productCode"] });
  const plain: Template = { id: "x", name: "x", description: "x", version: 1, inputs: { accepts: ["protocol"] },
    questions: [{ id: "a", name: "A", ask: "?", answer: "text" }] };
  assert.deepEqual(normalise(plain).inputs, { accepts: ["protocol"], requires: [] });
});

test("row counts come from the library: anchors, and related documents that share a grouping field", () => {
  const d = (docId: string, docType: string, protocolNo: string | null): DocumentMeta => ({ docId, docType, protocolNo } as DocumentMeta);
  const docs = [d("P1", "protocol", "S-1"), d("P2", "protocol", "S-2"), d("A1", "amendment", "S-1"), d("A9", "amendment", "S-9")];
  assert.deepEqual(libraryCounts(byId("stability-protocols"), docs), { main: 2, related: 1 });
});
