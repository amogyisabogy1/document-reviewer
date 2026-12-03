// Choose the chunks the model sees for one cell, and describe exactly what was searched.
// That description becomes Cell.searchedScope, so "absent" can be told apart from "not looked at".
import type { Chunk, DocumentMeta, Question } from "../schema/types.ts";
import type { Index } from "./db.ts";

export const SEND_ALL_UP_TO = 400; // ~200k characters: read in full; only larger units fall back to keyword retrieval
export const TOP_K = 15;

export type Retrieved = { chunks: Chunk[]; docs: DocumentMeta[]; searchedScope: string; complete: boolean };

/** Chunks from documents on the compared side of a comparison (reads does not apply there). */
export function retrieveCompared(index: Index, docs: DocumentMeta[], q: Question, rowKey?: string): Retrieved {
  return retrieve(index, docs, { ...q, reads: undefined }, rowKey);
}

export function retrieve(index: Index, unitDocs: DocumentMeta[], q: Question, rowKey?: string): Retrieved {
  const docs = q.reads?.length ? unitDocs.filter((d) => q.reads!.includes(d.docType)) : unitDocs;
  const all = docs.flatMap((d) => index.chunks(d.docId, d.docVersion));
  const complete = all.length <= SEND_ALL_UP_TO;
  const chunks = complete ? all : index.search(`${q.ask} ${rowKey ?? ""}`, docs, TOP_K);
  return { chunks, docs, complete, searchedScope: describe(docs, all, chunks, complete, q, unitDocs) };
}

function describe(docs: DocumentMeta[], all: Chunk[], sent: Chunk[], complete: boolean, q: Question,
                  unitDocs: DocumentMeta[]): string {
  if (!docs.length) {
    return `This row has no ${q.reads!.map((t) => t.replace(/-/g, " ")).join(" or ")} documents to read, so nothing was searched.`;
  }
  const parts = docs.map((d) => {
    const mine = sent.filter((c) => c.docId === d.docId && c.docVersion === d.docVersion);
    const pages = [...new Set(mine.map((c) => c.page))].sort((a, b) => a - b);
    const ocr = d.ocr ? ", scanned text" : "";
    return complete
      ? `${d.docId} v${d.docVersion} (${d.pageCount === 1 ? "1 page" : `all ${d.pageCount} pages`}${ocr})`
      : `${d.docId} v${d.docVersion} (pages ${pages.join(", ") || "none"} of ${d.pageCount}${ocr})`;
  });
  return complete
    ? `Read in full: ${parts.join("; ")}.`
    : `Searched by keyword and read the ${sent.length} most relevant of ${all.length} passages: ${parts.join("; ")}. Other pages were not read.`;
}
