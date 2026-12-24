'use client';
import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A side drawer on desktop, bottom sheet on mobile. Focus-trapped, Esc-closable and scroll-locked via Radix.
 * `size` sets the desktop width; `footer` pins an action bar under the scrolling body; `headerExtra` sits beside the title.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  headerExtra,
  size = 'md',
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  headerExtra?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 animate-fade-in bg-black/55 backdrop-blur-[2px]" />
        <Dialog.Content
          className={cn(
            'fixed z-50 flex max-h-[88dvh] flex-col overflow-hidden border border-border bg-overlay shadow-overlay inset-x-0 bottom-0 animate-sheet-up rounded-t-2xl',
            'md:inset-y-0 md:right-0 md:left-auto md:max-h-none md:animate-sheet-in md:rounded-none md:rounded-l-2xl',
            size === 'sm' && 'md:w-[24rem]',
            size === 'md' && 'md:w-[28rem]',
            size === 'lg' && 'md:w-[40rem]',
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-border p-4">
            <div className="min-w-0">
              <Dialog.Title className="text-base font-semibold tracking-tight">{title}</Dialog.Title>
              <Dialog.Description className={description ? 'text-sm text-muted-foreground' : 'sr-only'}>
                {description ?? title}
              </Dialog.Description>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {headerExtra}
              <Dialog.Close className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Close">
                <X className="size-5" />
              </Dialog.Close>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-4">{children}</div>
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface p-3">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Same component, for callers who think in "drawer" terms. */
export const Drawer = Sheet;
export const SheetTrigger = Dialog.Trigger;
