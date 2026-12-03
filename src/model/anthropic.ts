// Real model implementation. small -> Claude Haiku 5.5, frontier -> Claude Opus 5.5.
// Structured output constrains the JSON shape; the engine still validates the value and
// verifies every quote, because a well-formed answer can still be wrong.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { MetadataRequest, MetadataResult, ModelAnswer, ModelClient, ModelRequest, ModelResult, Tier } from "./types.ts";
import { METADATA_SCHEMA, METADATA_SYSTEM, metadataPrompt } from "./metadata.ts";
import { MODELS, costUSD } from "./pricing.ts";
import { SYSTEM, documentsPrompt, outputSchema, questionPrompt } from "./prompt.ts";

export { MODELS };

// One limit on Claude calls in flight for the whole process, shared by every running review and metadata proposal.
// Raise or lower with RA_MAX_CALLS to match the account's rate limits; the SDK retries 429/529 with backoff.
const MAX_CALLS = Number(process.env.RA_MAX_CALLS ?? 64);
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active < MAX_CALLS) active++;
  else await new Promise<void>((r) => waiting.push(r)); // the releasing call hands its slot straight over
  try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else active--; }
}
export const callsInFlight = () => ({ active, waiting: waiting.length, max: MAX_CALLS });

// Hedging: a call still running after this long gets a duplicate; the first to finish wins and the other is
// cancelled. Measured: fast model median about 2 s, p90 about 7 s; careful model median about 5.5 s, max about 11 s.
// Both answers go through the same validation and quote check, so this changes speed, not what is accepted.
// Cost: costUSD counts only the winning call; a cancelled duplicate is billed for what it used and not recorded.
const HEDGE_MS: Record<Tier, number> = {
  small: Number(process.env.RA_HEDGE_SMALL_MS ?? 5000),
  frontier: Number(process.env.RA_HEDGE_FRONTIER_MS ?? 12000),
};

export class AnthropicModel implements ModelClient {
  readonly name = "anthropic";
  private client = new Anthropic({ maxRetries: 6 });

  async answer(req: ModelRequest): Promise<ModelResult> {
    const wait = HEDGE_MS[req.tier];
    if (!(wait > 0)) return slot(() => this.once(req));
    const a = new AbortController(), b = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const first = slot(() => this.once(req, a.signal)).then((r) => ({ r, loser: b }));
    const second = new Promise<{ r: ModelResult; loser: AbortController }>((resolve, reject) => {
      timer = setTimeout(() => slot(() => this.once(req, b.signal)).then((r) => resolve({ r, loser: a }), reject), wait);
    });
    try {
      const { r, loser } = await Promise.race([first, second]);
      loser.abort();
      return r;
    } finally { clearTimeout(timer); }
  }

  private async once(req: ModelRequest, signal?: AbortSignal): Promise<ModelResult> {
    const model = MODELS[req.tier];
    const schema = outputSchema(req.question);
    // Documents first, marked cacheable; the question after. Questions about the same documents share the prefix.
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: [
      { type: "text", text: documentsPrompt(req), cache_control: { type: "ephemeral" } },
      { type: "text", text: questionPrompt(req) },
    ] }];
    try {
      let parsed: unknown;
      let usage: { input_tokens: number; output_tokens: number };
      let stop: string | null;
      if (req.tier === "frontier") {
        // Server-side refusal fallback, on by default for Opus 5.5.
        const r = await this.client.beta.messages.parse({
          model, max_tokens: 16000, system: SYSTEM, messages,
          betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
          output_config: { effort: "high", format: betaZodOutputFormat(schema) },
        }, { signal });
        parsed = r.parsed_output; usage = r.usage; stop = r.stop_reason;
      } else {
        const r = await this.client.messages.parse({
          model, max_tokens: 16000, system: SYSTEM, messages,
          output_config: { effort: "medium", format: zodOutputFormat(schema) },
        }, { signal });
        parsed = r.parsed_output; usage = r.usage; stop = r.stop_reason;
      }
      const u = usage as { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
      const tokensUsed = u.input_tokens + u.output_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      const cost = costUSD(model, u);
      if (stop === "refusal") return { answer: null, tokensUsed, costUSD: cost, model, error: "refusal" };
      if (!parsed) return { answer: null, tokensUsed, costUSD: cost, model, error: `unparseable response (stop_reason ${stop})` };
      return { answer: parsed as ModelAnswer, tokensUsed, costUSD: cost, model };
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) throw err; // configuration problem: stop the run
      if (err instanceof Anthropic.APIError) {
        return { answer: null, tokensUsed: 0, model, error: `API ${err.status}: ${err.message}` };
      }
      throw err;
    }
  }

  async proposeMetadata(req: MetadataRequest): Promise<MetadataResult> {
    return slot(() => this.metadataOnce(req));
  }

  private async metadataOnce(req: MetadataRequest): Promise<MetadataResult> {
    const model = MODELS.small;
    try {
      const r = await this.client.messages.parse({
        model, max_tokens: 4000, system: METADATA_SYSTEM,
        messages: [{ role: "user", content: metadataPrompt(req) }],
        output_config: { effort: "low", format: zodOutputFormat(METADATA_SCHEMA) },
      });
      const tokensUsed = r.usage.input_tokens + r.usage.output_tokens;
      const cost = costUSD(model, r.usage);
      if (r.stop_reason === "refusal" || !r.parsed_output) return { fields: null, tokensUsed, costUSD: cost, model, error: `no usable response (stop_reason ${r.stop_reason})` };
      return { fields: r.parsed_output, tokensUsed, costUSD: cost, model };
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) throw err;
      if (err instanceof Anthropic.APIError) return { fields: null, tokensUsed: 0, model, error: `API ${err.status}: ${err.message}` };
      throw err;
    }
  }
}
