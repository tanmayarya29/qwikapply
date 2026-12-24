import * as React from 'react';
import { cn } from '@/lib/utils';

/** A keyboard key hint, e.g. <Kbd>Esc</Kbd> or <Kbd>⌘K</Kbd>. */
export function Kbd({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex min-w-5 items-center justify-center rounded-md border border-border border-b-2 bg-subtle px-1.5 font-mono text-[11px] font-medium leading-5 text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}
