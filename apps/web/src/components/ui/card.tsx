import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { AlertTriangle, Inbox } from 'lucide-react';
import { cn } from '@/lib/utils';
import { stageOfApp, stageTone, statusLabel, type StageFields } from '@/lib/status';
import { Button } from './button';

const card = cva('rounded-xl border text-foreground', {
  variants: {
    variant: {
      default: 'border-border bg-card shadow-raised',
      /** Quiet container: no shadow, tinted fill. */
      subtle: 'border-border/70 bg-subtle',
      /** Metric tile: slightly raised, tighter padding by default. */
      stat: 'border-border bg-card p-4 shadow-raised',
    },
  },
  defaultVariants: { variant: 'default' },
});

export function Card({ className, variant, ...props }: React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof card>) {
  return <div className={cn(card({ variant }), className)} {...props} />;
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        'animate-pulse rounded-lg bg-muted motion-reduce:animate-none',
        className,
      )}
    />
  );
}

/** Lines of placeholder text. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('space-y-2', className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn('h-3.5', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}

/** Placeholder shaped like a StatTile. */
export function SkeletonStat({ className }: { className?: string }) {
  return (
    <Card variant="stat" aria-hidden className={className}>
      <Skeleton className="h-3 w-20" />
      <Skeleton className="mt-3 h-7 w-16" />
    </Card>
  );
}

/** Placeholder shaped like a table row / list row. */
export function SkeletonRow({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('flex items-center gap-3 py-2.5', className)}>
      <Skeleton className="size-8 rounded-full" />
      <div className="flex-1 space-y-1.5">
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="h-3 w-1/4" />
      </div>
      <Skeleton className="h-5 w-16 rounded-full" />
    </div>
  );
}

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'violet' | 'teal';

const badge = cva(
  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium leading-5 whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'bg-muted text-foreground',
        brand: 'bg-accent text-accent-foreground',
        success: 'bg-success-bg text-success',
        warning: 'bg-warning-bg text-warning',
        danger: 'bg-danger-bg text-danger',
        info: 'bg-info-bg text-info',
        violet: 'bg-violet-bg text-violet',
        teal: 'bg-teal-bg text-teal',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

const DOT: Record<BadgeTone, string> = {
  neutral: 'bg-neutral-solid',
  brand: 'bg-primary',
  success: 'bg-success-solid',
  warning: 'bg-warning-solid',
  danger: 'bg-danger-solid',
  info: 'bg-info-solid',
  violet: 'bg-violet-solid',
  teal: 'bg-teal-solid',
};

/**
 * Small pill. Semantic tones (everything except neutral/brand) show a coloured dot by default; pass dot={false} to hide it
 * or dot to force it. The dot is decorative: the label always carries the meaning.
 */
export function Badge({
  className,
  tone,
  dot,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge> & { dot?: boolean }) {
  const t: BadgeTone = tone ?? 'neutral';
  const showDot = dot ?? (t !== 'neutral' && t !== 'brand');
  return (
    <span className={cn(badge({ tone }), className)} {...props}>
      {showDot && <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', DOT[t])} />}
      {children}
    </span>
  );
}

/** A status pill: tone from the stage, coloured dot + the plain label. */
export function StatusBadge({ app, className }: { app: StageFields; className?: string }) {
  return (
    <Badge tone={stageTone(stageOfApp(app))} dot className={className}>
      {statusLabel(app)}
    </Badge>
  );
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2.5 rounded-xl border border-dashed border-input/60 bg-subtle px-6 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl border border-border bg-card text-primary shadow-raised">
        <Icon className="size-6" />
      </div>
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message = 'Something went wrong while loading this.',
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-danger-solid/40 bg-danger-bg px-6 py-10 text-center">
      <AlertTriangle className="size-6 text-danger" aria-hidden />
      <p className="text-sm font-medium text-danger">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  );
}
