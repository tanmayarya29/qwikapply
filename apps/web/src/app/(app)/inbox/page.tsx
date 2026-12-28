'use client';
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { CheckCheck } from 'lucide-react';
import { api, type InboxKind } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { FinishList, isYoursToFinish } from '@/components/app/finish-list';
import { AnswersNudge, WaitingQuestions } from '@/components/app/waiting-questions';
import { InboxItemCard } from '@/components/app/inbox-item-card';

const FILTERS: { id: InboxKind | 'all'; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'question', label: 'Questions' },
  { id: 'approval', label: 'Approvals' },
  { id: 'login', label: 'To finish' },
  { id: 'captcha', label: 'Quick checks' },
  { id: 'info', label: 'Updates' },
];

export default function InboxPage() {
  const [kind, setKind] = useState<InboxKind | 'all'>('all');
  const q = useInfiniteQuery({
    queryKey: [...keys.inbox, 'list', kind],
    queryFn: ({ pageParam }) => api.inbox.list({ status: 'open', kind: kind === 'all' ? undefined : kind, cursor: pageParam, limit: 20 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const toFinish = items.filter(isYoursToFinish);
  // Questions are shown once each, above, for every job that asks them.
  const others = items.filter((i) => !isYoursToFinish(i) && i.kind !== 'question');

  return (
    <>
      <PageHeader title="Inbox" description="Everything that needs you, in one place." />
      <div role="group" aria-label="Filter" className="mb-4 flex gap-2 overflow-x-auto">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            aria-pressed={kind === f.id}
            onClick={() => setKind(f.id)}
            className={cn(
              'min-h-10 shrink-0 rounded-full border px-4 text-sm font-medium',
              kind === f.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted',
            )}
          >
            {f.label}
          </button>
        ))}
      </div>
      {(kind === 'all' || kind === 'question') && <><AnswersNudge /><WaitingQuestions /></>}
      {q.isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}</div>
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={CheckCheck} title={kind === 'question' ? 'No more questions' : 'You’re all caught up'} description="When we need an answer or your approval, it will show up here." />
      ) : (
        <>
          {(others.length > 0 || toFinish.length > 0) && (
            <div className="space-y-3" aria-live="polite">
              {others.length > 0 && (
                <ul className="space-y-3">
                  {others.map((it) => (
                    <li key={it.id}><InboxItemCard item={it} /></li>
                  ))}
                </ul>
              )}
              {toFinish.length > 0 && <FinishList items={toFinish} />}
            </div>
          )}
          {q.hasNextPage && (kind !== 'question' || others.length > 0 || toFinish.length > 0) && (
            <div className="mt-4 text-center">
              <Button variant="outline" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>Show more</Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
