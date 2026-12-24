'use client';
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Loader2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/card';

const MAX_AUTO_RETRIES = 6;

/**
 * The real PDF, shown inline from a short-lived link. A tailored version's PDF may still be
 * being made (the link answers 404), so we check again every few seconds and offer a button.
 * Word files can't be shown in the browser, so those get a download instead.
 */
export function ResumePreview({ id, name, refreshKey = 0, className = 'h-[70vh]' }: { id: string; name: string; refreshKey?: number; className?: string }) {
  const q = useQuery({
    queryKey: [...keys.resumes, id, 'file', refreshKey],
    queryFn: () => api.resumes.file(id),
    // The link lasts 10 minutes; stop reusing it a little before that.
    staleTime: 8 * 60_000,
    retry: (count, e) => !(e instanceof ApiError && e.status === 404) && count < 2,
  });
  const notReady = q.error instanceof ApiError && q.error.status === 404;
  const { refetch, errorUpdatedAt } = q;
  const tries = useRef(0);
  useEffect(() => {
    if (!notReady) { tries.current = 0; return; }
    if (tries.current >= MAX_AUTO_RETRIES) return;
    const t = setTimeout(() => { tries.current += 1; void refetch(); }, 5000);
    return () => clearTimeout(t);
  }, [notReady, refetch, errorUpdatedAt]);

  if (q.isLoading) return <Skeleton className={className} />;
  if (notReady) {
    return (
      <div role="status" className={`flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border p-6 text-center ${className}`}>
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
        <p className="text-sm">The PDF is being prepared. This usually takes under a minute.</p>
        <Button variant="outline" size="sm" onClick={() => q.refetch()} loading={q.isFetching}>Check again</Button>
      </div>
    );
  }
  if (q.isError) {
    return (
      <div role="alert" className={`flex flex-col items-center justify-center gap-3 rounded-lg border border-danger/40 bg-danger-bg p-6 text-center ${className}`}>
        <p className="text-sm text-danger">We couldn’t load the preview.</p>
        <Button variant="outline" size="sm" onClick={() => q.refetch()}>Try again</Button>
      </div>
    );
  }
  const file = q.data!;
  if (!/\.pdf$/i.test(file.fileName)) {
    return (
      <div className={`flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border p-6 text-center ${className}`}>
        <p className="text-sm">This is a Word or text file, which can’t be previewed here.</p>
        <a className="inline-flex items-center gap-2 text-sm font-medium text-primary underline" href={file.url} target="_blank" rel="noopener noreferrer">
          <Download className="size-4" aria-hidden />Download {file.fileName}
        </a>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <iframe title={`Preview of ${name}`} src={file.url} className={`w-full rounded-lg border border-border bg-card ${className}`} />
      <p className="text-xs text-muted-foreground">
        {file.source === 'rendered' ? 'This is the PDF made from your saved text.' : 'This is the file you uploaded.'}{' '}
        <a className="text-primary underline" href={file.url} target="_blank" rel="noopener noreferrer">Open in a new tab</a>
      </p>
    </div>
  );
}
