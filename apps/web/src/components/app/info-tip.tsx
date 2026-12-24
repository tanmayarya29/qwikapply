'use client';
import { useId, useState } from 'react';
import { Info } from 'lucide-react';

/** A small "?" that explains something. Opens on hover, focus or tap, and closes with Esc. */
export function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        className="rounded-full p-1 text-muted-foreground hover:text-foreground"
        onClick={() => setOpen((o) => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
      >
        <Info className="size-4" aria-hidden />
      </button>
      {open && (
        <span id={id} role="tooltip" className="absolute left-1/2 top-full z-30 mt-1 w-60 -translate-x-1/2 rounded-lg border border-border bg-card p-2 text-xs font-normal text-foreground shadow-lg">
          {children}
        </span>
      )}
    </span>
  );
}
