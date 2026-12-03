// Shared by the real and mock metadata proposers.
import { z } from "zod";
import type { MetadataRequest } from "./types.ts";

const str = z.string().nullable();
export const METADATA_SCHEMA = z.object({
  docType: z.string(), title: z.string(), docVersion: z.string(),
  product: str, productCode: str, applicationNumber: str, market: str, section: str, sequence: str,
  submissionDate: str, approvalStatus: str, protocolNo: str, studyNo: str,
});

export const METADATA_SYSTEM = `You classify one regulatory document and extract its metadata from its first pages.
Rules:
- Use only what the text says. If a field is not stated, return null. Do not guess sequence numbers, application numbers or dates.
- docType: use one of the listed document types when one fits; otherwise a short lowercase-hyphenated type.
- product / productCode: use a listed known product's exact name and code only if the document's application number is one of that product's applications, or the document names that product. Otherwise give the product (or drug substance) name as the document states it, and productCode null. Never assign a document to a known product just because the company or therapy area is similar.
- market: "United States", "European Union" or "Canada" when the application or authority makes it clear.
- submissionDate: the document's own date (letter date, effective date, issue date, or the date of the signature block), as YYYY-MM-DD.
- docVersion: the version stated on the document, or "1.0".`;

// What each known document type means. Without this, "a letter about our NDA" is easily filed as our submission.
export const DOC_TYPE_HINTS: Record<string, string> = {
  "ha-letter": "a letter FROM a health authority TO us: information request, complete response letter, list of questions, notice, advice letter",
  "submission": "something WE sent TO a health authority: a response, cover letter, resubmission",
  "approval-letter": "a health authority letter stating an application or supplement is approved",
  "ectd-module-3": "an eCTD Module 3 quality section we filed, e.g. 3.2.P.4 control of excipients",
  "spec": "a specification listing standards and acceptance criteria, e.g. 3.2.P.4.1",
  "protocol": "a stability study protocol", "amendment": "an amendment to a stability protocol",
  "deviation": "a deviation report", "study-report": "a stability or clinical study report",
  "certificate-of-analysis": "a supplier certificate of analysis for one lot",
};

export function metadataPrompt(req: MetadataRequest): string {
  return [
    `File name: ${req.filename}`,
    `Known document types:`,
    ...req.docTypes.map((t) => `- ${t}${DOC_TYPE_HINTS[t] ? `: ${DOC_TYPE_HINTS[t]}` : ""}`),
    `Known products:`,
    ...req.products.map((p) => `- ${p.name} (code ${p.code}; applications ${p.applications.join(", ") || "none"}; markets ${p.markets.join(", ") || "none"})`),
    "",
    "Text of the document (its first pages, then its last page, where signature blocks and dates often are):",
    "<document>",
    req.text,
    "</document>",
  ].join("\n");
}

/** The model names the product but only gives a code for products already in the library. Settle the code here so a
 *  person never has to pick a product the list cannot contain:
 *  - the application number belongs to a known product -> that product;
 *  - otherwise a new code: the application number without spaces ("BLA 761326" -> "BLA761326", the library's own
 *    style), else the product name in capitals; if that code is already a known product's, it is that product.
 *  Returns the fields to merge, and whether the product is new to the library. */
export function settleProduct(
  f: { product?: string | null; productCode?: string | null; applicationNumber?: string | null },
  known: { code: string; name: string; applications: string[] }[],
): { product: string | null; productCode: string | null; isNew: boolean } {
  const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  const app = f.applicationNumber ? norm(f.applicationNumber) : "";
  // A known product is trusted only if the document's application number is one of its own (or the document states
  // none). The model once filed a Novo Nordisk letter for BLA 761326 under Gvoke (NDA 212097); the number catches it.
  const hit = known.find((p) => p.code === f.productCode);
  const fits = (p: { applications: string[] }) => !app || !p.applications.length || p.applications.some((a) => norm(a) === app);
  if (hit && fits(hit)) return { product: hit.name, productCode: hit.code, isNew: false };
  // A rejected match also means the model's product name is that product's, not this document's.
  if (hit) f = { ...f, product: f.product && norm(f.product) !== norm(hit.name) ? f.product : null };
  const byApp = app ? known.find((p) => p.applications.some((a) => norm(a) === app)) : undefined;
  if (byApp) return { product: byApp.name, productCode: byApp.code, isNew: false };
  if (!f.product && !app) return { product: null, productCode: null, isNew: false };
  const base = app || f.product!.toUpperCase().replace(/\(.*?\)/g, "").trim().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  if (!base) return { product: f.product ?? null, productCode: null, isNew: false };
  // The same code as a known product means the same product ("Spinraza" -> SPINRAZA): reuse it rather than fork it.
  const same = known.find((p) => p.code === base);
  if (same && fits(same)) return { product: same.name, productCode: same.code, isNew: false };
  // No name to show (the model's was rejected): label the product by its application number.
  return { product: f.product ?? f.applicationNumber ?? null, productCode: same ? `${base}-2` : base, isNew: true };
}

/** Documents uploaded together often describe one product under different names: an assessment report says
 *  "ribociclib succinate", its SmPC says "Kisqali". Two NEW products in one upload are merged when they come from
 *  documents of different types and either document's text names the other's product. Documents of the same type
 *  (a batch of letters) are never merged: those are usually different products. Mutates and returns the items. */
export function reconcileBatch<T extends { docType?: string | null; product?: string | null; productCode?: string | null; isNew: boolean; text: string }>(items: T[]): T[] {
  const word = (name: string) => (name.toLowerCase().match(/[a-z][a-z0-9-]{3,}/) ?? [""])[0];
  const fresh = items.filter((i) => i.isNew && i.productCode && i.product);
  for (const a of fresh) for (const b of fresh) {
    if (a === b || a.productCode === b.productCode || a.docType === b.docType) continue;
    const wa = word(a.product!), wb = word(b.product!);
    if (!wa || !wb || !(b.text.toLowerCase().includes(wa) || a.text.toLowerCase().includes(wb))) continue;
    // Keep the name that reads as a brand (shorter, usually what the label says); move every b-coded item over.
    const [keep, drop] = a.product!.length <= b.product!.length ? [a, b] : [b, a];
    const from = drop.productCode;
    for (const i of items) if (i.productCode === from) { i.productCode = keep.productCode; i.product = keep.product; }
  }
  return items;
}
