import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Data table. `stickyHeader` pins the header inside the scroll area (give the wrapper a max height via maxHeightClass),
 * `zebra` stripes rows, `density="compact"` tightens cell padding. Numeric cells: pass `numeric` to Td/Th.
 */
export function Table({
  className,
  wrapperClassName,
  density = 'default',
  zebra,
  stickyHeader,
  maxHeightClass,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement> & {
  density?: 'default' | 'compact';
  zebra?: boolean;
  stickyHeader?: boolean;
  maxHeightClass?: string;
  wrapperClassName?: string;
}) {
  return (
    <div
      className={cn('overflow-auto rounded-xl border border-border bg-card shadow-raised', stickyHeader && (maxHeightClass ?? 'max-h-[70dvh]'), wrapperClassName)}
      tabIndex={stickyHeader ? 0 : undefined}
    >
      <table
        data-density={density}
        data-zebra={zebra ? '' : undefined}
        data-sticky={stickyHeader ? '' : undefined}
        className={cn('group/table w-full border-collapse text-left text-sm', className)}
        {...props}
      />
    </div>
  );
}

export const THead = ({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <thead className={cn('bg-surface text-xs text-muted-foreground', className)} {...p} />
);
export const TBody = ({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <tbody className={cn('divide-y divide-border', className)} {...p} />
);
export const Tr = ({ className, ...p }: React.HTMLAttributes<HTMLTableRowElement>) => (
  <tr className={cn('transition-colors hover:bg-muted/60 group-data-[zebra]/table:even:bg-subtle', className)} {...p} />
);
export const Th = ({ className, numeric, ...p }: React.ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) => (
  <th
    scope="col"
    className={cn(
      'border-b border-border bg-surface px-3 py-2.5 text-xs font-semibold uppercase tracking-wide group-data-[density=compact]/table:py-1.5 group-data-[sticky]/table:sticky group-data-[sticky]/table:top-0 group-data-[sticky]/table:z-10',
      numeric && 'text-right',
      className,
    )}
    {...p}
  />
);
export const Td = ({ className, numeric, ...p }: React.TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) => (
  <td
    className={cn('px-3 py-3 align-middle group-data-[density=compact]/table:py-1.5', numeric && 'num text-right', className)}
    {...p}
  />
);
