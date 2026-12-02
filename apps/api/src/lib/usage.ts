import type { Db } from '../db.js';

/** Unit prices in USD. Bump PRICE_VERSION whenever a rate changes so old entries stay explainable. */
export const PRICE_VERSION = '2026-12b';
export const PRICES = {
  model_fast_in: 0.1 / 1e6, model_fast_out: 0.4 / 1e6,
  model_escalation_in: 0.75 / 1e6, model_escalation_out: 3.75 / 1e6,
  gateway_fee: 0.055,
  render: 0.025,
  source_fetch: 0.005,
} as const;

export async function recordUsage(db: Db, workspaceId: string, e: { runId?: string | null; stage: string; kind: string; units: number; costUsd: number }) {
  await db.query('insert into usage_entries(workspace_id, run_id, stage, kind, units, price_version, cost_usd) values ($1,$2,$3,$4,$5,$6,$7)', [
    workspaceId, e.runId ?? null, e.stage, e.kind, e.units, PRICE_VERSION, e.costUsd,
  ]);
}
export function modelCost(tier: 'fast' | 'escalation', inTokens: number, outTokens: number) {
  const base = tier === 'fast'
    ? inTokens * PRICES.model_fast_in + outTokens * PRICES.model_fast_out
    : inTokens * PRICES.model_escalation_in + outTokens * PRICES.model_escalation_out;
  return base * (1 + PRICES.gateway_fee);
}
