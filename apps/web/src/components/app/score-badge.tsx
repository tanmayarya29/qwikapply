import { cn } from '@/lib/utils';
import { scoreTone } from '@/lib/status';

const STROKE = { great: 'stroke-success-solid', good: 'stroke-primary', fair: 'stroke-warning-solid' } as const;
const WORD = { great: 'strong match', good: 'good match', fair: 'partial match' } as const;

/**
 * Circular match meter: the ring fills to the score, the number sits inside in tabular numerals.
 * The accessible name carries the number and a word, so colour is never the only signal.
 */
export function ScoreBadge({ score, size = 'md' }: { score: number | null | undefined; size?: 'sm' | 'md' | 'lg' }) {
  if (score == null) return null;
  const pct = Math.min(100, Math.max(0, Math.round(score)));
  const tone = scoreTone(score);
  const px = size === 'sm' ? 28 : size === 'lg' ? 52 : 38;
  const sw = size === 'lg' ? 4 : 3.5;
  const r = (px - sw) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span
      role="img"
      aria-label={`${pct}% match, ${WORD[tone]}`}
      title="How well this job fits your resume"
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: px, height: px }}
    >
      <svg width={px} height={px} viewBox={`0 0 ${px} ${px}`} className="-rotate-90" aria-hidden>
        <circle cx={px / 2} cy={px / 2} r={r} fill="none" strokeWidth={sw} className="stroke-muted" />
        <circle
          cx={px / 2}
          cy={px / 2}
          r={r}
          fill="none"
          strokeWidth={sw}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          className={cn(STROKE[tone], 'transition-[stroke-dashoffset] duration-200')}
        />
      </svg>
      <span
        aria-hidden
        className={cn('num-mono absolute font-semibold text-foreground', size === 'sm' ? 'text-[10px]' : size === 'lg' ? 'text-base' : 'text-xs')}
      >
        {pct}
      </span>
    </span>
  );
}
