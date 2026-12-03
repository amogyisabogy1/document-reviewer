// Reviews are data. This loads every reviews/*.json at startup and rejects any that the
// generic engine cannot run. There is no per-review code anywhere.
import type { DocSelector, Question, Review } from "../schema/types.ts";
import { FILTERABLE } from "./db.ts";

const ANSWERS = ["text", "date", "list", "table", "choice"] as const;

function selectorErrors(s: DocSelector | undefined, where: string): string[] {
  if (!s || typeof s !== "object") return [`${where}: missing document selector`];
  switch (s.from) {
    case "upload":
      return Array.isArray(s.docIds) ? [] : [`${where}: upload.docIds must be an array`];
    case "search": {
      const e: string[] = [];
      if (!s.filters || typeof s.filters !== "object") e.push(`${where}: search.filters must be an object`);
      else for (const k of Object.keys(s.filters))
        if (!(FILTERABLE as readonly string[]).includes(k)) e.push(`${where}: unknown search filter "${k}"`);
      if (!Array.isArray(s.confirmed)) e.push(`${where}: search.confirmed must be an array`);
      return e;
    }
    case "bundle": {
      if (!Array.isArray(s.anchors)) return [`${where}: bundle needs anchors[]`];
      const lists = Array.isArray(s.matchOn) ? [s.matchOn] : s.matchOn && typeof s.matchOn === "object" ? Object.values(s.matchOn) : null;
      if (!lists) return [`${where}: bundle.matchOn must be a list of fields or a map of docType -> fields`];
      return lists.flat().filter((f) => !(FILTERABLE as readonly string[]).includes(f)).map((f) => `${where}: unknown matchOn field "${f}"`);
    }
    case "related": {
      const e = typeof s.docType === "string" && s.sameProduct === true ? []
        : [`${where}: related needs docType and sameProduct: true`];
      if (s.alsoDocTypes !== undefined && (!Array.isArray(s.alsoDocTypes) || s.alsoDocTypes.some((t) => typeof t !== "string" || !t)))
        e.push(`${where}: related.alsoDocTypes must be a list of document types`);
      if (s.filedAfter !== undefined && s.filedAfter !== true) e.push(`${where}: related.filedAfter must be true when given`);
      if (s.filedAfter && s.latestApproved) e.push(`${where}: related.filedAfter and latestApproved cannot be combined`);
      return e;
    }
    default:
      return [`${where}: unknown selector "${(s as { from: string }).from}"`];
  }
}

export function validateReview(r: Review): string[] {
  const e: string[] = [];
  if (!r.id) e.push("review: missing id");
  if (!r.name) e.push(`${r.id}: missing name`);
  e.push(...selectorErrors(r.documents, `${r.id}.documents`));
  if (!Array.isArray(r.questions) || !r.questions.length) e.push(`${r.id}: needs at least one question`);
  const ids = new Set<string>();
  for (const q of r.questions ?? []) {
    const w = `${r.id}.${q.id}`;
    if (!q.id || ids.has(q.id)) e.push(`${w}: missing or duplicate question id`);
    ids.add(q.id);
    if (!q.name || !q.ask) e.push(`${w}: needs name and ask`);
    if (!(ANSWERS as readonly string[]).includes(q.answer)) e.push(`${w}: answer must be one of ${ANSWERS.join(", ")}`);
    if (q.answer === "choice" && (!Array.isArray(q.choices) || q.choices.length < 2))
      e.push(`${w}: answer "choice" requires at least two choices`);
    if (q.answer !== "choice" && q.choices) e.push(`${w}: choices given but answer is "${q.answer}"`);
    if (q.reads && !Array.isArray(q.reads)) e.push(`${w}: reads must be an array of doc types`);
    if (q.compareTo) e.push(...selectorErrors(q.compareTo, `${w}.compareTo`));
    if (q.recheckNotFound !== undefined && typeof q.recheckNotFound !== "boolean") e.push(`${w}: recheckNotFound must be true or false`);
    if (q.stakes !== undefined && q.stakes !== "high") e.push(`${w}: stakes must be "high" when given`);
    if (q.perDocument !== undefined) {
      if (q.perDocument !== true) e.push(`${w}: perDocument must be true when given`);
      if (q.id === r.splitBy) e.push(`${w}: the splitBy question is already asked once per document`);
    }
    if (q.compareOptional !== undefined) {
      if (q.compareOptional !== true) e.push(`${w}: compareOptional must be true when given`);
      if (!q.compareTo) e.push(`${w}: compareOptional only applies to a comparison (compareTo)`);
      if (q.answer === "choice") e.push(`${w}: compareOptional is for non-choice answers; a choice comparison uses onMissing`);
    }
    for (const [c, i] of Object.entries(q.intents ?? {})) {
      if (!q.choices?.includes(c)) e.push(`${w}: intents key "${c}" is not one of the question's choices`);
      if (!["success", "warning", "danger", "none"].includes(i)) e.push(`${w}: intent "${i}" is not success, warning, danger or none`);
    }
    for (const k of ["onMissing", "onAmbiguous"] as const) {
      if (q[k] === undefined) continue;
      if (!q.compareTo) e.push(`${w}: ${k} only applies to a comparison (compareTo)`);
      if (q.answer !== "choice" || !q.choices?.includes(q[k]!)) e.push(`${w}: ${k} "${q[k]}" must be one of the question's choices`);
    }
  }
  if (r.splitBy) {
    const sq = r.questions?.find((q: Question) => q.id === r.splitBy);
    if (!sq) e.push(`${r.id}: splitBy "${r.splitBy}" is not a question id`);
    else if (sq.answer !== "list") e.push(`${r.id}: splitBy question "${r.splitBy}" must have answer "list"`);
    else if (sq.compareTo) e.push(`${r.id}: splitBy question cannot be a comparison`);
  }
  return e;
}
