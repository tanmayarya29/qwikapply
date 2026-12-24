import * as React from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Card, type BadgeTone } from './card';

const ACCENT: Record<BadgeTone, string> = {
  neutral: 'text-muted-foreground',
  brand: 'text-primary',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-info',
  violet: 'text-violet',
  teal: 'text-teal',
};

export interface StatDelta {
  /** Text such as "+12%" or "3 this week". */
  value: string;
  direction?: 'up' | 'down' | 'flat';
  /** Whether this direction is good news (colours the delta green/red). Omit for neutral. */
  good?: boolean;
}

/**
 * Dashboard metric: label, big tabular number, optional delta (arrow + text, never colour alone),
 * optional hint, and a `sparkline` slot (any small chart node) on the right.
 */
export function StatTile({
  label,
  value,
  icon: Icon,
  tone = 'neutral',
  delta,
  hint,
  sparkline,
  className,
}: {
  label: string;
  value: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: BadgeTone;
  delta?: StatDelta;
  hint?: string;
  sparkline?: React.ReactNode;
  className?: string;
}) {
  const DeltaIcon = delta?.direction === 'up' ? ArrowUpRight : delta?.direction === 'down' ? ArrowDownRight : ArrowRight;
  return (
    <Card variant="stat" className={cn('flex flex-col gap-1', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {Icon && <Icon className={cn('size-4', ACCENT[tone])} aria-hidden />}
      </div>
      <div className="flex items-end justify-between gap-3">
        <p className="num-mono text-3xl font-semibold leading-none tracking-tight">{value}</p>
        {sparkline && <div className="h-8 min-w-0 shrink-0">{sparkline}</div>}
      </div>
      {(delta || hint) && (
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {delta && (
            <span
              className={cn(
                'inline-flex items-center gap-0.5 font-medium',
                delta.good === true && 'text-success',
                delta.good === false && 'text-danger',
              )}
            >
              <DeltaIcon className="size-3.5" aria-hidden />
              <span className="num">{delta.value}</span>
            </span>
          )}
          {hint && <span>{hint}</span>}
        </p>
      )}
    </Card>
  );
}
