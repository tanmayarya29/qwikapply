'use client';
import { useQuery } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { ExternalLink, X } from 'lucide-react';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { ErrorState, Skeleton } from '@/components/ui/card';

/** Shows the resume PDF inline on a short-lived signed link. The link is only requested while the dialog is open. */
export function ResumeViewer({ resumeId, name, open, onOpenChange }: { resumeId: string; name: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const q = useQuery({
    queryKey: ['resume-file', resumeId],
    queryFn: () => api.resumes.file(resumeId),
    enabled: open,
    staleTime: 0,
    gcTime: 0, // the signed URL expires; never reuse a cached one
  });
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/70" />
        <Dialog.Content className="fixed inset-3 z-[70] flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl md:inset-10">
          <div className="flex items-center justify-between gap-3 border-b border-border p-3">
            <Dialog.Title className="truncate text-base font-semibold">{name}</Dialog.Title>
            <Dialog.Description className="sr-only">The resume that was sent with this application.</Dialog.Description>
            <div className="flex items-center gap-2">
              {q.data && (
                <a href={q.data.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm text-primary underline">
                  Open in new tab <ExternalLink className="size-3.5" aria-hidden />
                </a>
              )}
              <Dialog.Close className="rounded-lg p-2 hover:bg-muted" aria-label="Close"><X className="size-5" /></Dialog.Close>
            </div>
          </div>
          <div className="min-h-0 flex-1">
            {q.isLoading ? (
              <div className="p-4"><Skeleton className="h-full min-h-64" /></div>
            ) : q.isError ? (
              <div className="p-4"><ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /></div>
            ) : q.data ? (
              <iframe src={q.data.url} title={`Resume: ${name}`} className="size-full border-0" />
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
