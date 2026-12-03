// Turn a review's DocSelector into units of work. A unit is the set of documents one row
// is answered from. For upload/search a unit is one document.
import type { DocSelector, DocumentMeta } from "../schema/types.ts";
import type { Index } from "./db.ts";

export type Unit = { unitId: string; docs: DocumentMeta[] };
export type Scope = { units: Unit[]; confirmed: boolean; note: string };

export function resolveDocuments(sel: DocSelector, index: Index): Scope {
  switch (sel.from) {
    case "upload": {
      const docs = sel.docIds.map((id) => {
        const d = index.doc(id);
        if (!d) throw new Error(`upload: no parsed document "${id}"`);
        return d;
      });
      return { units: docs.map(one), confirmed: true, note: `${docs.length} uploaded documents` };
    }
    case "search": {
      const hits = index.docs(sel.filters).filter((d) => d.parseStatus === "ok");
      if (sel.confirmed.length) {
        const keep = new Set(sel.confirmed);
        const docs = hits.filter((d) => keep.has(d.docId));
        return { units: docs.map(one), confirmed: true,
          note: `${docs.length} of ${hits.length} search hits confirmed by a reviewer` };
      }
      // Nobody has confirmed the scope yet. Run on every hit, but say so on the run.
      return { units: hits.map(one), confirmed: false,
        note: `${hits.length} search hits, scope NOT yet confirmed by a reviewer` };
    }
    case "bundle": {
      // One unit per anchor: the anchor plus every document whose matchOn fields equal the anchor's.
      const all = index.docs().filter((d) => d.parseStatus === "ok");
      const fieldsFor = (docType: string): string[] => Array.isArray(sel.matchOn)
        ? sel.matchOn : (sel.matchOn[docType] ?? sel.matchOn["*"] ?? []);
      const val = (d: DocumentMeta, f: string) => (d as unknown as Record<string, unknown>)[f];
      const units = sel.anchors.map((id) => {
        const anchor = index.doc(id);
        if (!anchor) throw new Error(`bundle: no parsed anchor document "${id}"`);
        const members = all.filter((d) => d.docId !== anchor.docId &&
          fieldsFor(d.docType).some((f) => val(d, f) != null && val(d, f) === val(anchor, f)));
        return { unitId: anchor.docId, docs: [anchor, ...members] };
      });
      const n = units.reduce((k, u) => k + u.docs.length, 0);
      return { units, confirmed: true, note: `${units.length} bundles, ${n} documents` };
    }
    case "related":
      throw new Error(`a "related" selector describes what a question compares against, not a review's documents`);
  }
}

function one(d: DocumentMeta): Unit {
  return { unitId: d.docId, docs: [d] };
}
