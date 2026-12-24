/** Wall-clock budget for one apply run (default 15 min). Env-tunable. */

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function runBudgetMs(): number {
  return positiveInt(process.env.APPLY_RUN_BUDGET_MS, 15 * 60_000);
}
