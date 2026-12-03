// Data model. The types in the first block are the spec's, verbatim.
// Everything below "Additions" is something the spec implied but did not
// define; each addition is called out in the step-1 checkpoint report.

// ───────────────────────────── spec types (verbatim) ─────────────────────────────

export type DocSelector =
  | { from: "upload"; docIds: string[] }
  | { from: "search"; filters: Record<string, string>; confirmed: string[] }
  | { from: "bundle"; anchors: string[]; matchOn: string[] | Record<string, string[]> }
    // extension: matchOn may be keyed by docType ("*" = any other type). A document joins an
    // anchor's bundle when any of the fields listed for its type equals the anchor's value.
  | { from: "related"; docType: string; sameProduct: true;
      market?: string; latestApproved?: true;
      // extension: also look at these document types (docType stays the main one, for labels).
      alsoDocTypes?: string[];
      // extension: only documents dated after the row's own document ("what happened after this letter").
      // Skips the eCTD lifecycle and sequence rungs, which answer "which version is current", not "what came later".
      filedAfter?: true };

export type Question = {
  id: string;
  name: string;            // column header
  ask: string;             // the question, in plain words
  answer: "text" | "date" | "list" | "table" | "choice";
  choices?: string[];      // required when answer = "choice"
  reads?: string[];        // doc types to read; default = every doc in the unit
  compareTo?: DocSelector; // present = comparison; requires 2 verified citations
  // ── extension (not in the original spec) ──
  // Outcomes the engine sets itself on a comparison, so no choice text is hard-coded in code.
  // Each must be one of this question's choices.
  //   onMissing:   the compared side has nothing to cite (nothing resolved, or it does not mention the
  //                item). Cell stays "ok" with one verified citation from the row's own document plus
  //                searchedScope for the compared side.
  //   onAmbiguous: several candidate documents and no reviewer confirmation (resolution rung 4).
  onMissing?: string;
  onAmbiguous?: string;
  // Display only: Tag intent per choice. Default: first choice success, onMissing/onAmbiguous
  // warning, others danger. "danger" is what the grid and the eval treat as flagged.
  intents?: Record<string, "success" | "warning" | "danger" | "none">;
  // Re-ask the frontier model when the small model says "not found". Off by default: measured on real data it
  // mostly produced weak, unsupported answers. Turn on for a question where a missed answer would be serious.
  recheckNotFound?: boolean;
  // A comparison whose compared side may update the answer but need not. When the compared document does not
  // mention the item (or there is none), the row's own document answers alone, with its own citation, instead of
  // the cell becoming "not found". Example: a due date that a later approval letter may replace with a
  // postmarketing deadline. Only for non-choice answers (a choice comparison uses onMissing instead).
  compareOptional?: true;
  // A wrong answer here is costly: always answered by the most capable model, whatever the routing rule.
  // This is the template author's call (how bad is a mistake?), not a model choice.
  stakes?: "high";
  // In a review with splitBy: asked once per document instead of once per row, and shown on the document's line
  // in the grid. For facts about the whole document, e.g. a letter's resubmission deadline, which is one date for
  // the letter and must not be repeated (or counted as overdue) on every item. Ignored without splitBy.
  perDocument?: true;
};

export type Review = {
  id: string;
  name: string;
  documents: DocSelector;
  splitBy?: string;        // id of a question whose list answer becomes the rows
  questions: Question[];
};

export type Chunk = {
  id: string;
  docId: string;
  docVersion: string;
  page: number;            // 1-based
  charStart: number;       // offsets into DocumentText.text (document-relative, see below)
  charEnd: number;         // exclusive
  text: string;            // === DocumentText.text.slice(charStart, charEnd)
  bbox?: [number, number, number, number];  // union of the chunk's glyph boxes, PDF points, origin top-left
};

export type Citation = {
  docId: string;
  docVersion: string;
  chunkId: string;
  page: number;
  charStart: number;
  charEnd: number;
  quote: string;
  verified: boolean;
};

export type Cell = {
  value: unknown | null;
  status: "ok" | "not_found" | "unverified";
  citations: Citation[];
  note?: string;
  searchedScope?: string;
  resolution?: string;
  tier: "small" | "frontier";
  tokensUsed: number;
  // extension: why the first attempt went to this model, in plain words for the evidence panel.
  routeReason?: string;
};

export type CellJob = {
  runId: string; rowId: string; questionId: string;
  status: "pending" | "running" | "done" | "failed";
  attempts: number;
  failureKind?: "retrieval" | "model" | "verification" | "absent";
  cacheKey: string;
};

// ───────────────────────────── Additions ─────────────────────────────


// Document metadata. The spec lists the fields ("product, application number,
// market, docType, sequence number, submission date, approval status, eCTD
// operation, version"); the shape and the extra fields are mine.
export type DocumentMeta = {
  docId: string;              // stable logical id, e.g. "TLV-US-SPEC-0006"
  docVersion: string;         // version label from the DMS, e.g. "2.0"
  contentHash: string;        // sha256 of the file bytes; dedupe key
  title: string;
  product: string | null;     // "Tolvarin 10 mg tablets"
  productCode: string | null; // "TLV" — needed by the stability bundle's matchOn
  applicationNumber: string | null;
  market: string | null;      // "United States" | "European Union" | "Canada"
  docType: string;            // "ectd-module-3" | "spec" | "ha-letter" | "approval-letter" | "submission" | "protocol" | "amendment" | "deviation" | "study-report" | "unknown"
  section: string | null;     // eCTD section, e.g. "3.2.P.4" — the cmc review's search filter needs it
  sequence: string | null;    // "0006"
  submissionDate: string | null;   // ISO date
  approvalStatus: "approved" | "pending" | "not-approved" | "not-applicable" | null;
  status: string | null;      // DMS lifecycle status: "current-approved" | "superseded" | "pending" | "under-review"; the cmc review's search filter needs it
  ectdOperation: "new" | "replace" | "append" | "delete" | null;
  leafId: string | null;          // eCTD leaf ID — needed for lifecycle replay
  modifiesLeafId: string | null;  // the leaf a replace/append/delete acts on
  protocolNo: string | null;      // stability bundle matchOn
  studyNo: string | null;         // stability bundle matchOn
  referencesSequences: string[];  // approval letters: which sequences they approve
  paths: string[];                // every location the same bytes were found at (dedupe)
  pageCount: number;
  ocr: boolean;                   // true if any page's text came from an OCR layer
  ocrPages: number[];
  parseStatus: "ok" | "failed";
  parseError?: string;
};

// One row per page. The viewer needs the page's full text to show the cited
// span in context, and the page image for later bbox rendering.
export type PageRecord = {
  docId: string;
  docVersion: string;
  page: number;
  charStart: number;   // where this page starts in DocumentText.text
  charEnd: number;
  imagePath: string;   // PNG rendered at parse time (150 dpi)
  width: number;       // PDF points
  height: number;
  textSource: "native" | "ocr" | "none";
};

// Word boxes, recorded now so the corpus never has to be re-parsed to add them.
// charStart/charEnd let a verified citation map straight to the boxes to draw.
export type WordBox = {
  docId: string;
  docVersion: string;
  page: number;
  idx: number;
  text: string;
  charStart: number;
  charEnd: number;
  bbox: [number, number, number, number];
};

// ───────────────────────────── Templates and review instances ─────────────────────────────
// A Template is what to look for (questions, row splitting, comparisons): config files in templates/,
// loaded at startup. A ReviewInstance is one launch of a template on a set of documents, with a
// frozen copy of the template, so later template edits never change what a past review asked.
// The engine runs a plain Review, composed from an instance (see src/catalog.ts).

export type Template = {
  id: string;
  name: string;
  description: string;
  version: number;
  builtIn?: boolean;
  defaultDocuments?: DocSelector;   // what a launch starts from when the user picks from the library
  inputs?: {
    accepts?: string[];             // doc types users are expected to drop for this task
    anchorType?: string;            // for bundle templates: dropped docs of this type become the anchors
    requires?: string[];            // metadata a dropped document must have for the task to work
  };
  splitBy?: string;
  questions: Question[];
};

export type ReviewInstance = {
  id: string;
  name: string;
  templateId: string;
  templateVersion: number;
  template: Template;               // frozen at launch
  documents: DocSelector;
  uploaded: string[];               // docIds the user dropped for this review
  createdAt: string;
};

// Metadata proposed for an uploaded file, confirmed by a person before anything depends on it.
export type MetadataFields = {
  docType: string; title: string; docVersion: string;
  product: string | null; productCode: string | null; applicationNumber: string | null; market: string | null;
  section: string | null; sequence: string | null; submissionDate: string | null; approvalStatus: string | null;
  protocolNo: string | null; studyNo: string | null;
};
