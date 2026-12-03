// Dollar cost of one API call from its usage block. Prices per 1M tokens (Claude API, Nov 2026):
// input, output, cache read, cache write (5-minute). Haiku 5.5 prices are for prompts up to 100K tokens.
export const PRICES: Record<string, { in: number; out: number; cacheRead: number; cacheWrite: number }> = {
  "claude-haiku-5-5": { in: 0.10, out: 0.50, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.20, cacheWrite: 5 },
};
// Which model each tier uses. Lives here (no SDK import) so the UI can price runs too.
export const MODELS = { small: "claude-haiku-5-5", frontier: "claude-opus-5-5" } as const;
export type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };

export function costUSD(model: string, u: Usage): number {
  const p = PRICES[model];
  if (!p) return 0;
  return (u.input_tokens * p.in + u.output_tokens * p.out + (u.cache_read_input_tokens ?? 0) * p.cacheRead
    + (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) / 1e6;
}
