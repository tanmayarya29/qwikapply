'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Users } from 'lucide-react';
import { api, type Outreach } from '@/lib/api';
import { errorMessage, keys, useKnownPeople } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { KnownPeoplePanel } from './known-people';
import { byKind, OutreachCard } from './outreach-card';

/** Messages for the same application belong together. */
function byApplication(messages: Outreach[]): Outreach[][] {
  const groups = new Map<string, Outreach[]>();
  for (const m of messages) groups.set(m.applicationId, [...(groups.get(m.applicationId) ?? []), m]);
  return [...groups.values()].map((g) => g.sort(byKind));
}

/** Connection and referral messages, one card per application: still to send, or already sent. */
export function OutreachList({ status }: { status: 'draft' | 'sent' }) {
  const q = useQuery({ queryKey: keys.outreach, queryFn: () => api.outreach.list() });
  const known = useKnownPeople();
  if (q.isLoading) return <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-56" />)}</div>;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const groups = byApplication((q.data ?? []).filter((m) => (status === 'draft' ? m.status === 'draft' : m.status !== 'draft')));
  if (!groups.length) {
    return (
      <EmptyState
        icon={Users}
        title={status === 'draft' ? 'Nothing to send' : 'Nothing sent yet'}
        description={status === 'draft' ? 'New drafts arrive each morning. You can also draft one from any application.' : 'Messages you mark as sent are kept here.'}
        action={status === 'draft' && <Link href="/applications"><Button>Open applications</Button></Link>}
      />
    );
  }
  return (
    <ul className="space-y-4">
      {groups.map((messages) => (
        <li key={messages[0].applicationId}>
          <Card className="p-4">
            <h2 className="font-semibold leading-snug">{messages[0].job.title}</h2>
            <p className="mb-5 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
              {messages[0].job.company}
              <a href={messages[0].job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline">
                View posting <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
              </a>
            </p>
            {status === 'draft' && known.has(messages[0].job.company) && (
              <div className="mb-8"><KnownPeoplePanel applicationId={messages[0].applicationId} company={messages[0].job.company} /></div>
            )}
            <div className="space-y-8">{messages.map((m) => <OutreachCard key={m.id} message={m} />)}</div>
          </Card>
        </li>
      ))}
    </ul>
  );
}
