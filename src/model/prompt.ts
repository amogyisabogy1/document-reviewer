// Prompt and output schema shared by every real model implementation.
import { z } from "zod";
import type { Question } from "../../schema/types.ts";
import type { ModelRequest } from "./types.ts";

export const SYSTEM = `You answer one question about regulatory documents, using only the numbered chunks provided.

Rules:
- Use only what the chunks say. Do not use outside knowledge to fill gaps.
- For every claim, cite the chunk it came from by its exact chunk ID, and copy the exact words you relied on as "quote". Copy them character for character from that chunk: no paraphrase, no ellipses, no added or removed words. Keep each quote to the shortest span that supports the answer, normally one sentence or one table row.
- Cite the chunk the words actually appear in. The same phrase can appear in several chunks; cite the one whose context supports your answer.
- If the chunks do not contain the answer, set found to false, value to null, and citations to an empty list. Do not guess, and do not write "not stated", "none" or "the chunks do not say" as the value: that is found = false.
- Every quote must itself support the claim. A sentence that merely mentions the item is not evidence for a grade, a standard, a justification or a date.
- Do not state page numbers or positions. Chunk IDs are the only location you give.`;

const ANSWER_HELP: Record<Question["answer"], string> = {
  text: "a short string stating the answer, in the document's own terms",
  date: "a date in YYYY-MM-DD form, or YYYY-MM when the document gives only a month and year (never invent a day); if the document gives a relative deadline, compute it and quote the words it was computed from",
  list: "an array of strings, one per item, each item named as the document names it",
  table: 'an object {"columns": [...], "rows": [[...], ...]}, every row the same length as columns',
  choice: "exactly one of the allowed choices",
};

export function valueSchema(q: Question): z.ZodType {
  switch (q.answer) {
    case "text": return z.string();
    case "date": return z.string();
    case "list": return z.array(z.string());
    case "table": return z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) });
    case "choice": return z.enum(q.choices as [string, ...string[]]);
  }
}

export function outputSchema(q: Question) {
  const base = {
    found: z.boolean(),
    value: valueSchema(q).nullable(),
    citations: z.array(z.object({ chunkId: z.string(), quote: z.string() })),
  };
  if (!q.compareTo) return z.object(base);
  return z.object({
    ...base,
    compareSideAbsent: z.boolean(),
    note: z.string(),
    pendingValue: valueSchema(q).nullable(),
  });
}

export function userPrompt(req: ModelRequest): string {
  const q = req.question;
  const out: string[] = [`Question (${q.name}): ${q.ask}`];
  if (req.row) out.push(`This question is about one row only: ${req.row.column} = "${req.row.key}". Answer for that item only.`);
  out.push(`Answer format: ${ANSWER_HELP[q.answer]}.`);
  if (q.answer === "choice") out.push(`Allowed choices: ${q.choices!.map((c) => `"${c}"`).join(", ")}.`);
  if (req.compare) {
    const c = req.compare;
    out.push(
      "",
      `This is a comparison. Chunks marked side="row" come from the document this row is about. ` +
      `Chunks marked side="compared" are the ${c.docType} it is compared against. ${c.resolution}`,
      `- Cite at least one quote from a side="row" chunk and at least one from a side="compared" chunk.`,
      `- If the side="compared" chunks do not mention this item at all${c.hasCompared ? "" : " (here there are none)"}, ` +
      `set compareSideAbsent to true and cite only the row's own document.` +
      (q.onMissing ? ` In that case the answer is "${q.onMissing}".` : "") +
      (q.compareOptional ? ` In that case answer from the row's own document alone.` : ""),
      `- Put one or two plain sentences in "note" saying how you decided and what each side says. Do not use em dashes.`,
      c.hasPending
        ? `- Chunks marked side="pending" are a later version that is submitted but not yet approved. Give "pendingValue": ` +
          `the answer if the comparison were made against the pending version instead, and cite at least one side="pending" chunk for it.`
        : `- There is no pending version: set "pendingValue" to null.`,
    );
  }
  return [documentsPrompt(req), out.join("\n")].join("\n\n");
}

/** The chunks alone. Sent as its own block before the question so it can be prompt-cached:
 *  every question about the same documents reuses it. */
export function documentsPrompt(req: ModelRequest): string {
  return req.chunks.map((ch) => {
    const side = ch.side ? ` side="${ch.side}"` : "";
    return `<chunk id="${ch.id}" doc="${ch.docId}" type="${ch.docType}"${side}>\n${ch.text}\n</chunk>`;
  }).join("\n");
}

/** The question part, sent after the documents. */
export function questionPrompt(req: ModelRequest): string {
  const full = userPrompt(req);
  return full.slice(documentsPrompt(req).length).trimStart();
}
