// Templates (templates/*.json, config loaded at startup) and review instances (data/reviews/*.json).
// The engine never sees either: it runs the plain Review that toReview() composes.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DocSelector, Review, ReviewInstance, Template } from "../schema/types.ts";
import { validateReview } from "./config.ts";

// Folders of templates, ":"-separated; new templates are saved to the first. The tests add fixtures/templates
// (the CMC and stability templates written for the synthetic library's 3.2.P.4 sections, specs and protocols).
const TEMPLATE_DIRS = (process.env.RA_TEMPLATES ?? "templates").split(":");
export const TEMPLATES = TEMPLATE_DIRS[0];
// The tests point this at fixtures/reviews (the sample reviews on the synthetic library).
export const INSTANCES = process.env.RA_REVIEWS ?? "data/reviews";
const EMPTY: DocSelector = { from: "upload", docIds: [] };

const asReview = (t: Template, documents: DocSelector): Review =>
  ({ id: t.id, name: t.name, documents, splitBy: t.splitBy, questions: t.questions });

export function validateTemplate(t: Template): string[] {
  const e = validateReview(asReview(t, t.defaultDocuments ?? EMPTY));
  if (!t.description) e.push(`${t.id}: needs a description`);
  if (!Number.isInteger(t.version) || t.version < 1) e.push(`${t.id}: version must be a positive integer`);
  const b = t.defaultDocuments;
  if (t.inputs?.anchorType && b && b.from !== "bundle") e.push(`${t.id}: inputs.anchorType only applies to a bundle template`);
  return e;
}

export function loadTemplates(dirs: string | string[] = TEMPLATE_DIRS): Template[] {
  const out: Template[] = [];
  const errors: string[] = [];
  for (const dir of [dirs].flat()) for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(dir, f), "utf8")) as Template;
    const e = validateTemplate(t);
    if (e.length) errors.push(`${f}:\n  ${e.join("\n  ")}`); else out.push(t);
  }
  if (errors.length) throw new Error("invalid template\n" + errors.join("\n"));
  return out.sort((a, b) => Number(!!b.builtIn) - Number(!!a.builtIn) || a.name.localeCompare(b.name));
}

export function saveTemplate(t: Template, dir = TEMPLATES): string[] {
  const e = validateTemplate(t);
  if (!e.length) writeFileSync(join(dir, `${t.id}.json`), JSON.stringify(t, null, 2) + "\n");
  return e;
}

export function loadInstances(dir = INSTANCES): ReviewInstance[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as ReviewInstance)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveInstance(i: ReviewInstance, dir = INSTANCES): string[] {
  const e = validateReview(toReview(i));
  if (!e.length) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${i.id}.json`), JSON.stringify(i, null, 2) + "\n"); }
  return e;
}

/** What the engine runs: the frozen template's questions on the instance's documents. */
export function toReview(i: ReviewInstance): Review {
  return { ...asReview(i.template, i.documents), id: i.id, name: i.name };
}

/** All launched reviews, as engine Reviews. */
export function loadReviews(dir = INSTANCES): Review[] {
  return loadInstances(dir).map(toReview);
}

export function instance(id: string, dir = INSTANCES): ReviewInstance | undefined {
  const f = join(dir, `${id}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : undefined;
}

/** Documents for a launch: dropped files become the template's anchors (bundle) or the upload list. */
export function documentsForLaunch(t: Template, droppedOrPicked: { docId: string; docType: string }[]): DocSelector {
  const d = t.defaultDocuments;
  if (d?.from === "bundle") {
    const anchors = droppedOrPicked.filter((x) => !t.inputs?.anchorType || x.docType === t.inputs.anchorType).map((x) => x.docId);
    return { ...d, anchors };
  }
  // Only the template's own document types become rows; anything else dropped alongside (responses,
  // specs, product information) is reference material in the library for comparisons to find.
  const accepts = t.inputs?.accepts ?? [];
  const rows = accepts.length ? droppedOrPicked.filter((x) => accepts.includes(x.docType)) : droppedOrPicked;
  return { from: "upload", docIds: rows.map((x) => x.docId) };
}

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
