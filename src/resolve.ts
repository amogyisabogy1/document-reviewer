// Resolve a `related` selector ("the current spec") for one row's filing.
// Ladder, recorded in Cell.resolution:
//   1. eCTD lifecycle replay of the application's backbones (new / replace / append / delete)
//   2. latest sequence with docType + approved, same application and market (metadata)
//   3. latest by submission date for that product and market (metadata)
//   4. candidates for a reviewer to confirm; none -> missing; several and unconfirmed -> ambiguous
// latestApproved: replay only approved sequences (approval = an approval letter that references
// the sequence, or, failing a letter, approved in metadata - said so in the text), then report any
// later submitted-but-unapproved version as pending. Without it: replay up to the filing's own sequence.
import type { DocSelector, DocumentMeta } from "../schema/types.ts";
import type { Index } from "./db.ts";

type Related = Extract<DocSelector, { from: "related" }>;
type Leaf = { applicationNumber: string; sequence: string; leafId: string; operation: string; modifiedLeafId: string | null };

export type Resolution = {
  status: "resolved" | "missing" | "ambiguous";
  rung: 1 | 2 | 3 | 4;
  docs: DocumentMeta[];               // the current version (base + any live appends)
  pending?: { docs: DocumentMeta[]; sequence: string; submitted: string | null };
  candidates?: DocumentMeta[];        // rung 4: what a reviewer would be asked to confirm
  text: string;                       // goes to Cell.resolution verbatim
};

const fmt = (iso: string | null | undefined) => {
  if (!iso) return "date unknown";
  const d = new Date(iso + "T00:00:00Z");
  return `${d.getUTCDate()} ${d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
};
const label = (d: DocumentMeta) => `${d.docId} v${d.docVersion}${d.sequence ? ` (seq ${d.sequence})` : ""}`;
// Document types in plain words, for the explanations people read in the evidence panel.
const NOUN: Record<string, string> = { spec: "specification", submission: "submission", "product-information": "product information",
  "approval-letter": "approval letter", "ectd-module-3": "Module 3 section", "ha-letter": "health authority letter" };
const noun = (t: string) => NOUN[t] ?? t.replace(/-/g, " ");
const theMarket = (m: string | null | undefined) => !m ? "any market" : /^(United|European)/.test(m) ? `the ${m}` : m;
const list = (xs: string[]) => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

function replay(leaves: Leaf[], include: (seq: string) => boolean, warnings: string[]): Set<string> {
  const live = new Set<string>();
  for (const l of leaves) {
    if (!include(l.sequence)) continue;
    const target = l.modifiedLeafId;
    switch (l.operation) {
      case "new": live.add(l.leafId); break;
      case "append":
        if (target && !live.has(target)) warnings.push(`sequence ${l.sequence} adds to a version that is not in effect`);
        live.add(l.leafId); break;
      case "replace":
        if (target && !live.delete(target)) warnings.push(`sequence ${l.sequence} replaces a version that was never in effect, so it is treated as new`);
        live.add(l.leafId); break;
      case "delete":
        if (target && !live.delete(target)) warnings.push(`sequence ${l.sequence} withdraws a version that was not in effect`);
        // appends hanging off a deleted leaf go with it
        for (const a of leaves) if (a.operation === "append" && a.modifiedLeafId === target) live.delete(a.leafId);
        break;
    }
  }
  return live;
}

export function resolveRelated(index: Index, sel: Related, filing: DocumentMeta, confirmed: string[] = []): Resolution {
  const market = sel.market ?? filing.market;
  const types = [...new Set([sel.docType, ...(sel.alsoDocTypes ?? [])])];
  // filedAfter: only what came after the row's own document. A row document with no date cannot be placed in time.
  const after = sel.filedAfter ? filing.submissionDate : undefined;
  const afterNote = sel.filedAfter ? ` dated after ${fmt(filing.submissionDate)}` : "";
  // No product on the row's document means "same product" cannot be established: nothing qualifies.
  const pool = !filing.productCode || (sel.filedAfter && !after) ? [] : types.flatMap((t) => index.docs({ docType: t })).filter((d) =>
    d.parseStatus === "ok" && d.productCode === filing.productCode && d.market === market && d.docId !== filing.docId &&
    (!after || (!!d.submissionDate && d.submissionDate > after)));
  const what = types.map(noun).join(" or ");
  const whats = types.length > 1 ? types.map(noun).join(" or ") + " documents" : `${what}s`;
  if (sel.filedAfter) return resolveAfter(sel, filing, pool, confirmed, what, whats, afterNote, market);
  const marketNote = market !== filing.market
    ? ` This document is for ${theMarket(filing.market)}. The review compares it with the ${market} ${what}, so no ${filing.market} ${what} was checked.` : "";
  const apps = [...new Set(pool.map((d) => d.applicationNumber).filter((a): a is string => !!a))];

  // ── Rung 1 ──
  if (apps.length === 1) {
    const app = apps[0];
    const byLeaf = new Map(pool.filter((d) => d.leafId).map((d) => [d.leafId!, d]));
    const leaves = (index.db.prepare("SELECT * FROM ectd_leaves WHERE applicationNumber = ? ORDER BY sequence")
      .all(app) as unknown as Leaf[])
      .filter((l) => byLeaf.has(l.leafId) || (l.operation === "delete" && l.modifiedLeafId && byLeaf.has(l.modifiedLeafId)));
    if (leaves.length) {
      const warnings: string[] = [];
      const seqs = [...new Set(leaves.map((l) => l.sequence))];
      const letters = index.docs({ docType: "approval-letter", applicationNumber: app });
      const byLetter = new Map<string, DocumentMeta>();
      for (const l of letters) for (const s of l.referencesSequences) byLetter.set(s, l);
      const seqDocs = (s: string) => index.docs({ applicationNumber: app, sequence: s });
      const metaApproved = new Set(seqs.filter((s) => !byLetter.has(s) && seqDocs(s).some((d) => d.approvalStatus === "approved")));
      const approved = (s: string) => byLetter.has(s) || metaApproved.has(s);
      const docsOf = (live: Set<string>) => [...live].map((id) => byLeaf.get(id)).filter((d): d is DocumentMeta => !!d)
        .sort((a, b) => a.sequence!.localeCompare(b.sequence!));

      if (sel.latestApproved) {
        const cur = docsOf(replay(leaves, approved, warnings));
        const sub = docsOf(replay(leaves, () => true, []));
        const lastApproved = cur.reduce((m, d) => (d.sequence! > m ? d.sequence! : m), "");
        const pend = sub.filter((d) => !cur.includes(d) && d.sequence! > lastApproved);
        const how = (d: DocumentMeta) => byLetter.has(d.sequence!)
          ? `approved by ${byLetter.get(d.sequence!)!.docId} on ${fmt(byLetter.get(d.sequence!)!.submissionDate)}`
          : `approved according to the document records, with no approval letter on file`;
        const skipped = seqs.filter((x) => !approved(x));
        const source = ` Found by following the eCTD history of ${app} (sequences ${list(seqs)}${skipped.length ? `; ${list(skipped)} not approved, so skipped` : ""}).`;
        const warn = warnings.length ? ` Note: ${warnings.join("; ")}.` : "";
        if (!cur.length) {
          return { status: "missing", rung: 1, docs: [], text: `No approved ${what} for this product is in effect.${source}${warn}${marketNote}` };
        }
        const res: Resolution = { status: "resolved", rung: 1, docs: cur,
          text: `Compared with ${list(cur.map((d) => label(d)))}, the current approved ${what}, ${list(cur.map(how))}.${source}${warn}${marketNote}` };
        if (pend.length) {
          const p = pend[pend.length - 1];
          res.pending = { docs: pend, sequence: p.sequence!, submitted: p.submissionDate };
          res.text += ` A newer version, ${list(pend.map(label))}, was submitted on ${fmt(p.submissionDate)} and is not approved yet.`;
        }
        return res;
      }
      // Same-submission view: what was live when this filing went in.
      const own = filing.applicationNumber === app && filing.sequence;
      const upTo = own ? filing.sequence! : "9999";
      const scope = own ? `in effect when this document was filed in sequence ${upTo}` : `filed for this product under ${app}`;
      const cur = docsOf(replay(leaves, (s) => s <= upTo, warnings));
      return cur.length
        ? { status: "resolved", rung: 1, docs: cur, text: `Compared with ${list(cur.map((d) => `${d.docId} v${d.docVersion} (submitted ${fmt(d.submissionDate)})`))}, the ${what}${cur.length > 1 ? "s" : ""} ${scope}.${marketNote}` }
        : { status: "missing", rung: 1, docs: [], text: `No ${what} ${scope} is in the library.${marketNote}` };
    }
  }

  // ── Rung 2 ──
  if (apps.length === 1) {
    const approved = pool.filter((d) => d.approvalStatus === "approved" && d.sequence)
      .sort((a, b) => b.sequence!.localeCompare(a.sequence!));
    if (approved.length) {
      return { status: "resolved", rung: 2, docs: [approved[0]],
        text: `Compared with ${label(approved[0])}, the latest approved ${what} by sequence number. There is no eCTD history for ${apps[0]}, so this relies on the document records being correct.${marketNote}` };
    }
  }

  // ── Rung 3 ──
  const dated = pool.filter((d) => d.submissionDate).sort((a, b) => b.submissionDate!.localeCompare(a.submissionDate!));
  if (dated.length && (dated.length === 1 || dated[0].submissionDate !== dated[1].submissionDate)) {
    return { status: "resolved", rung: 3, docs: [dated[0]],
      text: `Compared with ${label(dated[0])}, the most recent ${what} for this product in ${theMarket(market)} (submitted ${fmt(dated[0].submissionDate)}). There is no eCTD history or approval record to go by.${marketNote}` };
  }

  // ── Rung 4 ──
  const picked = pool.filter((d) => confirmed.includes(d.docId));
  if (picked.length) {
    return { status: "resolved", rung: 4, docs: picked, candidates: pool,
      text: `Compared with ${list(picked.map(label))}, chosen by a reviewer from ${pool.length} possible ${what}s.${marketNote}` };
  }
  if (pool.length === 1) {
    return { status: "resolved", rung: 4, docs: pool, candidates: pool,
      text: `Compared with ${label(pool[0])}, the only ${what} for this product in ${theMarket(market)} in the library.${marketNote}` };
  }
  if (!pool.length) {
    return { status: "missing", rung: 4, docs: [], candidates: [],
      text: `No ${what} for this product in ${theMarket(market)} is in the library.${marketNote}` };
  }
  return { status: "ambiguous", rung: 4, docs: [], candidates: pool,
    text: `${pool.length} possible ${what}s were found (${list(pool.map(label))}). None has been confirmed by a reviewer, so no comparison was made.${marketNote}` };
}

/** "What came after this document": the most recent qualifying document dated after the row's own. */
function resolveAfter(sel: Related, filing: DocumentMeta, pool: DocumentMeta[], confirmed: string[],
  what: string, whats: string, afterNote: string, market: string | null): Resolution {
  if (!filing.submissionDate) {
    return { status: "missing", rung: 3, docs: [], candidates: [],
      text: `This document has no date, so there is no way to tell which ${whats} came after it.` };
  }
  const dated = [...pool].sort((a, b) => b.submissionDate!.localeCompare(a.submissionDate!));
  if (dated.length && (dated.length === 1 || dated[0].submissionDate !== dated[1].submissionDate)) {
    const d = dated[0];
    const others = dated.length > 1 ? ` ${dated.length - 1} earlier one${dated.length > 2 ? "s" : ""} (${list(dated.slice(1).map(label))}) ${dated.length > 2 ? "were" : "was"} not used.` : "";
    return { status: "resolved", rung: 3, docs: [d], candidates: dated,
      text: `Compared with ${label(d)}, the most recent ${noun(d.docType)} for this product in ${theMarket(market)}${afterNote} (${fmt(d.submissionDate)}).${others}` };
  }
  const picked = pool.filter((d) => confirmed.includes(d.docId));
  if (picked.length) {
    return { status: "resolved", rung: 4, docs: picked, candidates: pool,
      text: `Compared with ${list(picked.map(label))}, chosen by a reviewer from ${pool.length} ${whats}${afterNote}.` };
  }
  if (!pool.length) {
    return { status: "missing", rung: 4, docs: [], candidates: [],
      text: `No ${what} for this product in ${theMarket(market)}${afterNote} is in the library.` };
  }
  return { status: "ambiguous", rung: 4, docs: [], candidates: pool,
    text: `${pool.length} ${whats}${afterNote} share the same date (${list(pool.map(label))}). None has been confirmed by a reviewer, so no comparison was made.` };
}
