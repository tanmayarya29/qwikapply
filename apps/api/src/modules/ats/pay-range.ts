/** One pay range as an employer published it on their job board. */
export interface PayRange {
  min?: number | null;
  max?: number | null;
  /** ISO code, like USD. */
  currency?: string | null;
  /** Left out when the board does not say; we never guess it. */
  period?: 'year' | 'month' | 'week' | 'day' | 'hour';
}

const amount = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 });

/** Reads "1 YEAR" (Ashby) and "per-year-salary" (Lever). Anything else, like "2 WEEK", stays unknown. */
export function payPeriod(raw: string | null | undefined): PayRange['period'] {
  const m = /^(?:1 |per-)(year|month|week|day|hour)\b/i.exec(raw ?? '');
  return m ? (m[1].toLowerCase() as PayRange['period']) : undefined;
}

/**
 * Text for the job card, like "USD 126,200 to 204,250 a year". Employers often publish one range per location or level;
 * those are joined per currency and period, and the text says the pay varies. Undefined when there is no usable amount.
 */
export function formatPay(ranges: PayRange[]): string | undefined {
  const groups = new Map<string, { lo: number; hi: number; upTo: boolean; from: boolean; tail: string; head: string; count: number }>();
  for (const r of ranges) {
    const min = r.min && r.min > 0 ? r.min : null;
    const max = r.max && r.max > 0 ? r.max : null;
    if ((min === null && max === null) || !/^[A-Z]{3}$/.test(r.currency ?? '')) continue;
    const lo = min ?? max!;
    const hi = max ?? min!;
    if (lo > hi) continue;
    const key = `${r.currency}|${r.period ?? ''}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { lo, hi, upTo: min === null, from: max === null, head: r.currency!, tail: r.period ? ` a${r.period === 'hour' ? 'n' : ''} ${r.period}` : '', count: 1 });
    } else if (g.lo !== lo || g.hi !== hi) {
      Object.assign(g, { lo: Math.min(g.lo, lo), hi: Math.max(g.hi, hi), upTo: g.upTo && min === null, from: g.from && max === null, count: g.count + 1 });
    }
  }
  if (!groups.size) return undefined;
  const parts = [...groups.values()].map((g) => {
    const range = g.upTo ? `up to ${amount(g.hi)}` : g.from ? `from ${amount(g.lo)}` : g.lo === g.hi ? amount(g.lo) : `${amount(g.lo)} to ${amount(g.hi)}`;
    return `${g.head} ${range}${g.tail}`;
  });
  const varies = groups.size > 1 || [...groups.values()].some((g) => g.count > 1);
  return parts.join('; ') + (varies ? ' (varies by location or level)' : '');
}
