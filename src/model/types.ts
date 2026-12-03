// The single interface every model call goes through. The model receives chunk IDs and
// text; it returns an answer, chunk IDs and exact quotes. It is never asked for, and its
// output schema has no field for, a page number or character offset.
import type { MetadataFields, Question } from "../../schema/types.ts";

export type Tier = "small" | "frontier";

export type Side = "row" | "compared" | "pending";
export type PromptChunk = { id: string; docId: string; docType: string; text: string; side?: Side };

export type ModelRequest = {
  tier: Tier;
  question: Question;
  row?: { key: string; column: string }; // set when the review is split into rows
  chunks: PromptChunk[];
  compare?: { docType: string; resolution: string; hasCompared: boolean; hasPending: boolean };
};

export type ModelCitation = { chunkId: string; quote: string };
export type ModelAnswer = {
  found: boolean; value: unknown; citations: ModelCitation[];
  // comparisons only
  compareSideAbsent?: boolean; note?: string; pendingValue?: unknown;
};

export type ModelResult = {
  answer: ModelAnswer | null; // null = unusable response (API error, refusal, unparseable)
  tokensUsed: number;
  costUSD?: number;           // from the API's usage block; 0 for the mock
  model: string;
  error?: string;
};

// Proposing metadata for an uploaded file. A person confirms it before any review uses it.
export type KnownProduct = { code: string; name: string; applications: string[]; markets: string[] };
export type MetadataRequest = { filename: string; text: string; docTypes: string[]; products: KnownProduct[] };
export type MetadataResult = { fields: Partial<MetadataFields> | null; tokensUsed: number; costUSD?: number; model: string; error?: string };

export interface ModelClient {
  readonly name: string;
  answer(req: ModelRequest): Promise<ModelResult>;
  proposeMetadata(req: MetadataRequest): Promise<MetadataResult>;
}
