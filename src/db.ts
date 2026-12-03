// Read access to the parse/index store built by scripts/parse_corpus.py.
import { DatabaseSync } from "node:sqlite";
import type { Chunk, DocumentMeta, PageRecord } from "../schema/types.ts";

const JSON_COLS = ["referencesSequences", "paths", "ocrPages"] as const;

// Metadata keys a `search` selector may filter on. Anything else is a config error,
// not a silent no-op filter.
export const FILTERABLE = [
  "docId", "product", "productCode", "applicationNumber", "market", "docType", "section",
  "sequence", "approvalStatus", "status", "ectdOperation", "protocolNo", "studyNo",
] as const;

type Row = Record<string, unknown>;

function toDoc(r: Row): DocumentMeta {
  const d = { ...r } as Record<string, unknown>;
  for (const c of JSON_COLS) d[c] = JSON.parse(String(r[c] ?? "[]"));
  d.ocr = Boolean(r.ocr);
  return d as unknown as DocumentMeta;
}

function toChunk(r: Row): Chunk {
  const c: Chunk = {
    id: String(r.id), docId: String(r.docId), docVersion: String(r.docVersion), page: Number(r.page),
    charStart: Number(r.charStart), charEnd: Number(r.charEnd), text: String(r.text),
  };
  if (r.bbox) c.bbox = JSON.parse(String(r.bbox));
  return c;
}

export class Index {
  readonly db: DatabaseSync;
  constructor(path = process.env.RA_INDEX ?? "data/index.sqlite") {
    this.db = new DatabaseSync(path, { readOnly: true });
  }

  docs(filters: Record<string, string> = {}): DocumentMeta[] {
    const keys = Object.keys(filters);
    for (const k of keys) {
      if (!(FILTERABLE as readonly string[]).includes(k)) throw new Error(`unknown filter field "${k}"`);
    }
    const where = keys.length ? "WHERE " + keys.map((k) => `${k} = ?`).join(" AND ") : "";
    return this.db.prepare(`SELECT * FROM documents ${where} ORDER BY docId, docVersion`)
      .all(...keys.map((k) => filters[k])).map((r) => toDoc(r as Row));
  }

  /** Latest version of a document when no version is given. */
  doc(docId: string, docVersion?: string): DocumentMeta | undefined {
    const r = docVersion
      ? this.db.prepare("SELECT * FROM documents WHERE docId = ? AND docVersion = ?").get(docId, docVersion)
      : this.db.prepare("SELECT * FROM documents WHERE docId = ? ORDER BY docVersion DESC LIMIT 1").get(docId);
    return r ? toDoc(r as Row) : undefined;
  }

  chunks(docId: string, docVersion: string): Chunk[] {
    return this.db.prepare("SELECT * FROM chunks WHERE docId = ? AND docVersion = ? ORDER BY charStart")
      .all(docId, docVersion).map((r) => toChunk(r as Row));
  }

  chunk(id: string): Chunk | undefined {
    const r = this.db.prepare("SELECT * FROM chunks WHERE id = ?").get(id);
    return r ? toChunk(r as Row) : undefined;
  }

  pages(docId: string, docVersion: string): PageRecord[] {
    return this.db.prepare("SELECT * FROM pages WHERE docId = ? AND docVersion = ? ORDER BY page")
      .all(docId, docVersion) as unknown as PageRecord[];
  }

  /** BM25 keyword search restricted to the given documents. Lower rank = better. */
  search(query: string, docs: { docId: string; docVersion: string }[], limit: number): Chunk[] {
    const terms = [...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])];
    if (!terms.length || !docs.length) return [];
    const match = terms.map((t) => `"${t}"`).join(" OR ");
    const docClause = docs.map(() => "(c.docId = ? AND c.docVersion = ?)").join(" OR ");
    return this.db.prepare(
      `SELECT c.* FROM chunks_fts f JOIN chunks c ON c.rowid = f.rowid
       WHERE chunks_fts MATCH ? AND (${docClause}) ORDER BY bm25(chunks_fts) LIMIT ?`,
    ).all(match, ...docs.flatMap((d) => [d.docId, d.docVersion]), limit).map((r) => toChunk(r as Row));
  }
}
