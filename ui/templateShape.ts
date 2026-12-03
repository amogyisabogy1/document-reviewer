// What a template needs from people, worked out from its questions instead of asked for separately.
// The builder shows these as sentences and writes them into the template on save, so the stored format
// (inputs.accepts / anchorType / requires, bundle matchOn) is unchanged and the engine and launch page
// keep reading it as before.
//
//   accepts   = the main document type, plus (when grouping) every type a question reads
//   matchOn   = one entry per related type; a new type starts with the fields the others use
//   requires  = what the main document must carry for grouping and comparisons to work:
//               the first field each related type is matched on, product for any comparison,
//               market for a comparison that looks in "the same market as the document"
import type { DocSelector, DocumentMeta, Template } from "../schema/types.ts";

export type Bundle = Extract<DocSelector, { from: "bundle" }>;

const PROTOCOL_FAMILY = new Set(["protocol", "amendment", "deviation", "study-report"]);

export const isGrouped = (t: Template) => t.defaultDocuments?.from === "bundle";
export const mainType = (t: Template): string | undefined => t.inputs?.anchorType ?? t.inputs?.accepts?.[0];

export function matchMap(t: Template): Record<string, string[]> {
  if (t.defaultDocuments?.from !== "bundle") return {};
  const m = t.defaultDocuments.matchOn;
  return Array.isArray(m) ? { "*": m } : m;
}

/** The field a new grouping starts with. */
export const defaultGroupField = (main?: string) => (main && PROTOCOL_FAMILY.has(main) ? "protocolNo" : "productCode");

const everyQuestionFilters = (t: Template) => t.questions.every((q) => q.reads?.length);

/** Document types grouped in with the main one: whatever the questions read, plus existing grouping rules
 *  when some question reads "all documents in the row" (then nothing narrows the group). */
export function relatedTypes(t: Template): string[] {
  const main = mainType(t);
  const read = t.questions.flatMap((q) => q.reads ?? []);
  const kept = everyQuestionFilters(t) ? [] : Object.keys(matchMap(t)).filter((k) => k !== "*");
  return [...new Set([...read, ...kept])].filter((d) => d !== main);
}

/** The template with its inputs and grouping rules derived from the questions. */
export function normalise(t: Template): Template {
  const main = mainType(t);
  if (!main) return t;
  const req = new Set<string>();
  for (const q of t.questions) {
    if (q.compareTo?.from !== "related") continue;
    if (q.compareTo.sameProduct) req.add("productCode");
    if (!q.compareTo.market) req.add("market");
  }
  if (!isGrouped(t)) {
    return { ...t, inputs: { accepts: [main], requires: [...req] } };
  }
  const old = matchMap(t);
  const rel = relatedTypes(t);
  const fallback = old["*"] ?? Object.values(old)[0] ?? [defaultGroupField(main)];
  const matchOn: Record<string, string[]> = {};
  for (const r of rel) matchOn[r] = old[r] ?? fallback;
  if (!everyQuestionFilters(t) && old["*"]) matchOn["*"] = old["*"];
  if (!Object.keys(matchOn).length) matchOn["*"] = fallback;
  for (const fields of Object.values(matchOn)) if (fields[0]) req.add(fields[0]);
  return {
    ...t,
    defaultDocuments: { ...(t.defaultDocuments as Bundle), matchOn },
    inputs: { accepts: [main, ...rel], anchorType: main, requires: [...req] },
  };
}

/** How many rows the template would make over the whole library right now (before any list split). */
export function libraryCounts(t: Template, docs: DocumentMeta[]): { main: number; related: number } {
  const main = mainType(t);
  if (!main) return { main: 0, related: 0 };
  const byId = new Map(docs.map((d) => [d.docId, d]));
  const all = [...byId.values()];
  const anchors = all.filter((d) => d.docType === main);
  if (!isGrouped(t)) return { main: anchors.length, related: 0 };
  const m = matchMap(t);
  const rel = new Set<string>();
  for (const a of anchors) {
    for (const d of all) {
      if (d.docType === main) continue;
      const fields = m[d.docType] ?? m["*"];
      const get = (x: DocumentMeta, f: string) => (x as unknown as Record<string, unknown>)[f];
      if (fields?.some((f) => get(a, f) != null && get(a, f) === get(d, f))) rel.add(d.docId);
    }
  }
  return { main: anchors.length, related: rel.size };
}
