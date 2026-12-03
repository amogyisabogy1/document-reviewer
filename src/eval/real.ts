// Scores runs on real documents against outside answer keys (corpus/real/answer-key.json, built by
// scripts/compile_real_keys.py from DailyMed, EU SmPCs, openFDA, the FDA PMR/PMC database and arca.inc).
// The keys cover part of each task only; what they cannot check is listed as "no outside key".
import type { DocumentMeta } from "../../schema/types.ts";
import type { RunResult } from "../engine/run.ts";

export type Key = {
  products: Record<string, { market: string; excipients: string[]; shelfLifeMonths: number[]; storageMaxC: number[] }>;
  letters: Record<string, {
    approvedLater: boolean; addressees: string[]; letters: { date: string; addressee: string | null }[];
    pmr: { kind: string; due: string; description: string }[];
    arca: { date: string; readable: boolean; topics: string[] }[] | null;
  }>;
};
export type Tally = { k: number; n: number; misses: string[] };
const tally = (): Tally => ({ k: 0, n: 0, misses: [] });
const add = (t: Tally, ok: boolean, miss: string) => { t.n++; if (ok) t.k++; else t.misses.push(miss); };

// ───────── excipient names ─────────
// Word order, grade suffixes, hydrates, E numbers and a few EU/US naming differences are ignored.
const SYN: [RegExp, string][] = [
  [/\bsilica\b|\bsilicon dioxide\b/g, "silica"], [/\bmacrogol\b|\bpolyethylene glycol\b|\bpeg\b/g, "polyethylene glycol"],
  [/\bpoly\s*\(?\s*vinyl alcohol\)?|\bpolyvinyl alcohol\b/g, "polyvinyl alcohol"],
  [/\bferric oxide\b|\biron oxide\b/g, "iron oxide"], [/\blaurilsulfate\b|\blauryl sulfate\b|\bdodecyl sulfate\b/g, "lauryl sulfate"],
  [/\bwater for injections?\b|\bpurified water\b|\bsterile water\b/g, "water"], [/\b(l-?|levo)menthol\b/g, "menthol"],
  [/\bedta\b|\bedetate\b|\bedetic acid\b/g, "edetate"], [/\bhydrogen carbonate\b/g, "bicarbonate"],
  [/\bhydroxypropylcellulose\b/g, "hydroxypropyl cellulose"], [/\bl-(histidine|methionine|arginine)\b/g, "$1"],
  [/\btrisodium citrate\b/g, "sodium citrate"], [/\bglycollate\b/g, "glycolate"], [/\bferrosoferric oxide\b/g, "iron oxide black"],
  [/^\s*hcl\b/g, "hydrochloric acid"], [/^\s*naoh\b/g, "sodium hydroxide"], [/^\s*wfi\b/g, "water"],
  [/\bsimethicone\b/g, "dimethicone"], [/\bcp\b/g, " "],
  [/n-?\s*dodecyl\s*\.?\s*beta\s*\.?\s*-?\s*d-?\s*maltoside|\bdodecyl maltoside\b|\bddm\b/g, "dodecylmaltoside"],
];
const DROP = /\b(usp|nf|ph\.? ?eur\.?|ep|jp|bp|unspecified|anhydrous|mono|di|tri|hemi|sesqui)?hydrate\b|\b(usp|nf|ph\.? ?eur\.?|ep|jp|bp|unspecified|anhydrous|type [a-c]|form|grade|fcf|e ?\d+[a-z]?|\d+(\.\d+)?|k\d+(-\d+)?|wamw|disodium|sodium salt|salt|monohydrochloride|hydrochloride)\b/g;
export function normExcipient(s: string): string {
  let t = s.toLowerCase().replace(/\(([^)]*)\)/g, (m, inner) => /vinyl/.test(inner) ? m : " ").replace(/[’']/g, "");
  for (const [re, to] of SYN) t = t.replace(re, to);
  t = t.replace(/[,;:.]/g, " ").replace(DROP, " ").replace(/[^a-z0-9& -]/g, " ");
  return [...new Set(t.split(/\s+/).filter((w) => w && w !== "and" && w !== "of"))].sort().join(" ");
}
// One-word names that say too little to match on their own ("sodium" must not match "sodium chloride").
const GENERIC = new Set(["sodium", "potassium", "calcium", "magnesium", "acid", "oxide", "cellulose", "chloride", "hydroxide",
  "phosphate", "citrate", "water", "iron", "stearate", "starch", "alcohol", "glycol", "lactose", "sucrose"]);
export function sameExcipient(a: string, b: string): boolean {
  const x = normExcipient(a), y = normExcipient(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const xs = x.split(" "), ys = y.split(" ");
  const [small, big] = xs.length <= ys.length ? [xs, ys] : [ys, xs];
  // "iron oxide" matches "iron oxide red"; one-word names must match exactly ("sodium" never matches anything).
  if (small.length === 1) return !GENERIC.has(small[0]) && small[0].length >= 6 && big.includes(small[0]);
  return small.every((w) => big.includes(w));
}

// ───────── stability ─────────
export function monthsIn(text: string): number[] {
  return [...text.matchAll(/(\d+)\s*-?\s*(years?|months?|yrs?)/gi)]
    .map((m) => Number(m[1]) * (/^y/i.test(m[2]) ? 12 : 1));
}
/** The main storage condition: refrigerated beats room temperature; 0 = no special condition. */
export function mainStorage(maxC: number[]): number | undefined {
  for (const c of [8, 25, 30, 0]) if (maxC.includes(c)) return c;
  return maxC[0];
}
export function mentionsStorage(text: string, c: number): boolean {
  const t = text.toLowerCase();
  if (/(?<!not |do not |don't )store above/.test(t)) return false; // "store above 25°C" reverses the instruction
  if (c === 0) return /no special|without (any )?(special|specific)|does not require|not require any special/.test(t);
  if (c === 8) return /2\s*°?\s*c?\s*(to|-|–|and)\s*8\s*°?\s*c|refrigerat/.test(t);
  return new RegExp(`\\b${c}\\s*°?\\s*c\\b|\\b${c}\\s*º`).test(t);
}

/** Do the stability study conditions fit the label? Refrigerated labels need a 5°C (2 to 8°C) long-term arm;
 *  room-temperature labels need a 25°C or 30°C arm and no refrigerated long-term arm only. */
export function studyFitsLabel(text: string, c: number): boolean {
  const t = text.toLowerCase();
  const cold = /(?<![\d.])5\s*°?\s*[c±]|2\s*°?\s*c?\s*(to|-|–|and)\s*8\s*°?\s*c|refrigerat/.test(t);
  const room = /\b(25|30)\s*°?\s*[c±º]/.test(t);
  if (c === 8) return cold;
  return room;
}

// ───────── letters ─────────
export const TOPICS: Record<string, RegExp> = {
  stability: /stabilit|shelf.?life|expir/i, specifications: /specification|acceptance criteri/i,
  methods: /analytical|method/i, substance: /drug substance|active (pharmaceutical )?ingredient|\bAPI\b/i,
  container: /container|closure|packag/i, process: /process|manufactur/i,
  sterility: /steril|endotoxin|bioburden|aseptic/i, impurities: /impurit|degradant|nitrosamine/i,
};
const surname = (name: string) => name.split(",")[0].trim().split(/\s+/).pop()!.replace(/[’']/g, "'").replace(/[.;:]+$/, "").toLowerCase();
/** An addressee openFDA itself redacted ("(b) (6)") is no key at all. */
const named = (a: string) => !/\(b\)\s*\(\d\)/.test(a) && /[a-z]{2}/i.test(a);
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** Is the letter dated `iso` (YYYY-MM-DD) in this file? Looks for its date line, e.g. "June 29, 2026" or "06/29/2026". */
export function letterIn(body: string, iso: string): boolean {
  const [y, m, d] = iso.split("-").map(Number);
  return new RegExp(`${MONTHS[m - 1]}\\s+0?${d},?\\s+${y}`).test(body) ||
    body.includes(`${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}/${y}`);
}
const RESUBMIT = /within (one|1) year|resubmit or take (other|one of the other) action|314\.110|601\.3\b/i;
/** openFDA dates are MM/DD/YYYY. */
const isoDate = (s: string | null | undefined) => { const m = s?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[1]}-${m[2]}` : undefined; };
const appNo = (d?: DocumentMeta) => d?.applicationNumber?.match(/(\d{6})/)?.[1];
const text = (v: unknown) => JSON.stringify(v ?? "").replace(/\\n/g, " ");

export type RealScore = {
  kind: "excipients" | "stability" | "letters"; units: number; unkeyed: string[];
  parts: Record<string, Tally>;
};

export function scoreReal(kind: RealScore["kind"], run: RunResult, key: Key, doc: (id: string) => DocumentMeta | undefined,
                          textOf: (id: string) => string = () => "",
                          approvalAfter: (app: string, date: string) => boolean = () => true): RealScore {
  const parts: Record<string, Tally> = {};
  const p = (name: string) => (parts[name] ??= tally());
  const units = [...new Set(run.rows.map((r) => r.unitId))];
  const unkeyed: string[] = [];
  for (const unit of units) {
    const d = doc(unit);
    const rows = run.rows.filter((r) => r.unitId === unit);
    const cells = (rowId: string) => run.cells[rowId] ?? {};
    const label = d?.productCode ?? unit;
    if (kind === "excipients") {
      const k = d?.productCode ? key.products[d.productCode] : undefined;
      if (!k || !k.excipients.length) { unkeyed.push(label); continue; }
      const names = rows.map((r) => r.key ?? "");
      for (const e of k.excipients) add(p("excipient found (vs key list)"), names.some((n) => sameExcipient(n, e)), `${label}: missed ${e}`);
      for (const r of rows) {
        const inKey = k.excipients.some((e) => sameExcipient(r.key ?? "", e));
        add(p("row is a real excipient (in key list)"), inKey, `${label}: ${r.key}`);
        const v = (cells(r.rowId).vsPI?.value as { choice?: string } | null)?.choice;
        if (v) add(p("label comparison agrees with key"), inKey ? v !== "not listed in product information" : v !== "consistent",
          `${label}: ${r.key} = ${v} (key ${inKey ? "lists it" : "does not list it"})`);
      }
    } else if (kind === "stability") {
      const k = d?.productCode ? key.products[d.productCode] : undefined;
      if (!k) { unkeyed.push(label); continue; }
      const c = cells(rows[0]?.rowId ?? unit);
      // Older reviews had a seventh column with the approved shelf life and storage; the brief's six questions do not.
      if (c.shelfLife?.status === "ok") {
        const said = text(c.shelfLife.value);
        if (k.shelfLifeMonths.length) {
          // Not an accuracy measure: the EPAR gives the shelf life at approval, today's SmPC often a later extension.
          add(p("info: shelf life same as today's SmPC"), monthsIn(said).some((m) => k.shelfLifeMonths.includes(m)),
            `${label}: said "${said.slice(1, 90)}" key ${k.shelfLifeMonths.join("/")} months`);
        }
      }
      const main = mainStorage(k.storageMaxC);
      const st = c.storage?.status === "ok" ? text(c.storage.value) : "";
      if (main !== undefined) {
        add(p("study storage fits the label's storage"), studyFitsLabel(st, main),
          `${label}: said "${st.slice(0, 90)}" key ${main === 0 ? "no special condition" : `up to ${main}°C`}`);
      }
    } else {
      const app = appNo(d), k = app ? key.letters[app] : undefined;
      if (!k) { unkeyed.push(label); continue; }
      let ownerKeyText: string | undefined;
      const body0 = () => (ownerKeyText ??= textOf(unit).toLowerCase().replace(/[’']/g, "'"));
      const items = rows.filter((r) => r.key && r.key !== r.unitId) as (typeof rows[number] & { key: string })[];
      for (const r of items) {
        const c = cells(r.rowId);
        const met = (c.met?.value as { choice?: string } | null)?.choice ?? "(blank)";
        // A later approval is evidence only if its letter is in the library; without it "cannot determine" is right.
        const evidence = k.approvedLater && approvalAfter(app!, d?.submissionDate ?? "");
        const good = evidence ? ["met", "partially met"].includes(met) : met === "cannot determine";
        add(p(evidence ? "Met? when a later approval letter is in the library" : "Met? when there is no later approval letter"),
          good, `${label}: ${r.key.slice(0, 60)} = ${met}`);
        // Owner is scored only when the key is fair: one letter in the file (multi-cycle files have several
        // addressees) and the addressee's name is in our copy (openFDA's copy is sometimes less redacted).
        const body = (ownerKeyText ??= textOf(unit).toLowerCase().replace(/[’']/g, "'"));
        const names = k.addressees.filter(named);
        const fair = k.letters.length === 1 && names.some((a) => body.includes(surname(a)));
        if (!fair) p("owner names the letter's addressee").misses.push(`${label}: not scored (${k.letters.length > 1 ? "several letters in one file" : !names.length ? "addressee redacted in the key" : "addressee not in our copy"})`);
        if (fair) {
          const o = c.owner?.status === "ok" ? text(c.owner.value).toLowerCase().replace(/[’']/g, "'") : "";
          add(p("owner names the letter's addressee"), names.some((a) => o.includes(surname(a))),
            `${label}: owner "${o.slice(1, 60)}" key ${names[0]}`);
        }
        // A due date must be the item's own deadline. The letter's one-year resubmission rule applies to the whole
        // application; resting a due date on it repeats one date on every item (and made every item "overdue").
        if (c.due?.status === "ok" && !RESUBMIT.test(r.key) && !/resubmi/i.test(r.key)) {
          const quotes = (c.due.citations ?? []).map((x) => x.quote).join(" ");
          add(p("due date is the item's own (not the resubmission rule)"), !RESUBMIT.test(quotes),
            `${label}: ${r.key.slice(0, 50)} due ${(c.due.value as { date?: string }).date} rests on "${quotes.match(RESUBMIT)?.[0] ?? ""}"`);
        }
        if (met === "partially met") {
          const due = (c.due?.value as { date?: string } | null)?.date;
          const pm = k.pmr.map((x) => { const [mm, , yy] = x.due.split("/"); return `${yy}-${mm.padStart(2, "0")}`; });
          if (pm.length) add(p("due date matches a PMR/PMC due date"), !!due && pm.includes(due.slice(0, 7)),
            `${label}: due ${due ?? "(blank)"}; database ${pm.join(", ")}`);
          else p("due date matches a PMR/PMC due date").misses.push(`${label}: no PMR/PMC in database (CMC items are not listed), not scored`);
        }
      }
      // Resubmission deadline (asked once per letter): the latest letter in this file, per openFDA, plus one year.
      const rb = cells(unit).resubmitBy;
      if (rb && !RESUBMIT.test(body0())) {
        // This copy has no resubmission sentence (some letters omit it, some are redacted): "not found" is right.
        add(p("resubmission deadline = latest letter date + 1 year"), rb.status === "not_found", `${label}: no resubmission sentence in our copy, said ${rb.status}`);
      } else if (rb) {
        const dates = k.letters.map((l) => isoDate(l.date)).filter((x): x is string => !!x && letterIn(body0(), x)).sort();
        const latest = dates.at(-1);
        if (!latest) p("resubmission deadline = latest letter date + 1 year").misses.push(`${label}: not scored (letter date not found in our copy)`);
        else {
          const want = `${Number(latest.slice(0, 4)) + 1}${latest.slice(4)}`;
          const got = rb.status === "ok" ? (rb.value as { date?: string }).date : undefined;
          add(p("resubmission deadline = latest letter date + 1 year"), got === want, `${label}: said ${got ?? rb.status}, letter ${latest}, expected ${want}`);
        }
      }
      // arca flags each letter; a file is scored on the letters it holds (dated on or before the file's date).
      const body = (ownerKeyText ??= textOf(unit).toLowerCase().replace(/[’']/g, "'"));
      const held = (k.arca ?? []).filter((a) => a.readable && letterIn(body, a.date));
      if (held.length) {
        const all = items.map((r) => `${r.key} ${text(cells(r.rowId).commitment?.value)}`).join(" ");
        for (const t of new Set(held.flatMap((a) => a.topics))) if (!TOPICS[t]?.test(body)) {
          p("arca topic covered by our request list").misses.push(`${label}: ${t} not scored (not in our copy of the letter; redacted)`);
        } else add(p("arca topic covered by our request list"), TOPICS[t]?.test(all) ?? false, `${label}: ${t}`);
      }
    }
  }
  return { kind, units: units.length, unkeyed, parts };
}

export function kindOf(templateId: string): RealScore["kind"] | undefined {
  if (/excipient/.test(templateId)) return "excipients";
  if (/stability/.test(templateId)) return "stability";
  if (/ha-commitments/.test(templateId)) return "letters";
  return undefined;
}
