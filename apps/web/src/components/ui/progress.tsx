import { cn } from '@/lib/utils';
import type { BadgeTone } from './card';

const FILL: Record<BadgeTone, string> = {
  neutral: 'bg-neutral-solid',
  brand: 'bg-primary',
  success: 'bg-success-solid',
  warning: 'bg-warning-solid',
  danger: 'bg-danger-solid',
  info: 'bg-info-solid',
  violet: 'bg-violet-solid',
  teal: 'bg-teal-solid',
};

/** A determinate progress bar. `label` is the accessible name; pass showValue to print the percentage beside it. */
export function Progress({
  value,
  max = 100,
  label,
  tone = 'brand',
  size = 'md',
  showValue,
  className,
}: {
  value: number;
  max?: number;
  label: string;
  tone?: BadgeTone;
  size?: 'sm' | 'md';
  showValue?: boolean;
  className?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.round(value)}
        className={cn('w-full overflow-hidden rounded-full bg-muted', size === 'sm' ? 'h-1.5' : 'h-2.5')}
      >
        <div className={cn('h-full rounded-full transition-[width] duration-200 ease-out', FILL[tone])} style={{ width: `${pct}%` }} />
      </div>
      {showValue && <span className="num w-10 shrink-0 text-right text-xs font-medium text-muted-foreground">{Math.round(pct)}%</span>}
    </div>
  );
}
