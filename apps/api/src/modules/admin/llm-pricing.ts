/**
 * Per-model USD list prices, per MILLION tokens. These are ESTIMATES used only for the admin cost
 * overview: update them here when provider pricing changes. A model missing from the table costs 0 and is
 * reported with `priced: false` so the gap is visible instead of silently wrong.
 */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20 },
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
  'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
  'gemini-3.5-flash': { inputPerMTok: 0.3, outputPerMTok: 2.5 },
  'gemini-helium': { inputPerMTok: 1.5, outputPerMTok: 7.5 },
  'gemini-3.8-flash': { inputPerMTok: 1.5, outputPerMTok: 7.5 },
  'gemini-3.6-flash': { inputPerMTok: 1.5, outputPerMTok: 7.5 },
  'gemini-3.5-flash-lite': { inputPerMTok: 0.3, outputPerMTok: 2.5 },
  'gemini-2.5-flash': { inputPerMTok: 0.3, outputPerMTok: 2.5 },
  'gemini-2.5-flash-lite': { inputPerMTok: 0.1, outputPerMTok: 0.4 },
  'gemini-2.5-pro': { inputPerMTok: 1.25, outputPerMTok: 10 },
  'gemini-2.0-flash': { inputPerMTok: 0.1, outputPerMTok: 0.4 },
  'gemini-embedding-001': { inputPerMTok: 0.15, outputPerMTok: 0 },
  'gpt-5': { inputPerMTok: 1.25, outputPerMTok: 10 },
  'gpt-5-mini': { inputPerMTok: 0.25, outputPerMTok: 2 },
  'text-embedding-3-small': { inputPerMTok: 0.02, outputPerMTok: 0 },
};

/** Looks a model up by exact id, ignoring a Bedrock `anthropic.` prefix and a trailing `-v1:0`/date suffix. */
export function priceFor(model: string): ModelPrice | null {
  const id = model.replace(/^[a-z]+\./, '').replace(/-(v\d+(:\d+)?|\d{8})$/, '');
  return MODEL_PRICES[model] ?? MODEL_PRICES[id] ?? null;
}

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): { costUsd: number; priced: boolean } {
  const price = priceFor(model);
  if (!price) return { costUsd: 0, priced: false };
  const costUsd = (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1_000_000;
  return { costUsd, priced: true };
}
