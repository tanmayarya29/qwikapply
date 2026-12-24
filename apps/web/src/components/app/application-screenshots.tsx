'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { api, type ApplicationScreenshot } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Skeleton } from '@/components/ui/card';

/** What the page looked like when a run stopped. Only fetched when the application has screenshots. */
export function ApplicationScreenshots({ id }: { id: string }) {
  const q = useQuery({ queryKey: [...keys.applications, id, 'screenshots'], queryFn: () => api.applications.screenshots(id), staleTime: 5 * 60_000 });
  const [open, setOpen] = useState<ApplicationScreenshot | null>(null);
  if (q.isLoading) return <Skeleton className="h-20" />;
  if (q.isError) return <p role="alert" className="text-sm text-danger">{errorMessage(q.error)}</p>;
  const shots = q.data ?? [];
  if (shots.length === 0) return null;
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">Where it stopped</h3>
      <p className="mb-2 text-xs text-muted-foreground">We keep these for a short time, then delete them.</p>
      <ul className="grid grid-cols-3 gap-2">
        {shots.map((s) => {
          const when = new Date(s.takenAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
          return (
            <li key={s.key}>
              <button type="button" onClick={() => setOpen(s)} className="block w-full overflow-hidden rounded-lg border border-border hover:opacity-90" aria-label={`Enlarge screenshot from ${when}`}>
                {/* Presigned storage URL: next/image cannot optimise it */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.url} alt={`Screenshot of the page on ${when}`} loading="lazy" className="aspect-[3/4] w-full object-cover object-top" />
              </button>
              <p className="mt-1 truncate text-xs text-muted-foreground">{when}</p>
            </li>
          );
        })}
      </ul>
      <Dialog.Root open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/70" />
          <Dialog.Content className="fixed inset-4 z-[70] flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl md:inset-12">
            <div className="flex items-center justify-between gap-3 border-b border-border p-3">
              <Dialog.Title className="text-base font-semibold">Screenshot</Dialog.Title>
              <Dialog.Description className="sr-only">A full-page screenshot of where the application stopped.</Dialog.Description>
              <Dialog.Close className="rounded-lg p-2 hover:bg-muted" aria-label="Close"><X className="size-5" /></Dialog.Close>
            </div>
            <div className="overflow-auto p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {open && <img src={open.url} alt="Full-page screenshot of where the application stopped" className="mx-auto h-auto max-w-full" />}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
