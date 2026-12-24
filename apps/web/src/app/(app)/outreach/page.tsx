'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Users } from 'lucide-react';
import { api, type Outreach } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { RecruiterEmailList } from '@/components/app/recruiter-email';
import { byKind, OutreachCard } from '@/components/app/outreach-card';

type View = 'draft' | 'sent' | 'emails';

/** Messages for the same application belong together. */
function byApplication(messages: Outreach[]): Outreach[][] {
  const groups = new Map<string, Outreach[]>();
  for (const m of messages) groups.set(m.applicationId, [...(groups.get(m.applicationId) ?? []), m]);
  return [...groups.values()].map((g) => g.sort(byKind));
}

export default function OutreachPage() {
  const [view, setView] = useState<View>('draft');
  const q = useQuery({ queryKey: keys.outreach, queryFn: () => api.outreach.list() });
  const groups = byApplication((q.data ?? []).filter((m) => (view === 'draft' ? m.status === 'draft' : m.status !== 'draft')));

  return (
    <>
      <PageHeader title="Referrals" description="Each morning we draft messages for your best new jobs. You choose who to write to, and you send them." />
      <div className="mb-4 flex items-center gap-2">
        <label htmlFor="outreach-view" className="text-sm font-medium">Show</label>
        <Select id="outreach-view" className="w-auto" value={view} onChange={(e) => setView(e.target.value as View)}>
          <option value="draft">To send</option>
          <option value="sent">Sent</option>
          <option value="emails">Emails to recruiters</option>
        </Select>
      </div>
      {view === 'emails' ? (
        <RecruiterEmailList />
      ) : q.isLoading ? (
        <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-56" />)}</div>
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={Users}
          title={view === 'draft' ? 'Nothing to send' : 'Nothing sent yet'}
          description={view === 'draft' ? 'New drafts arrive each morning. You can also draft one from any application.' : 'Messages you mark as sent are kept here.'}
          action={view === 'draft' && <Link href="/applications"><Button>Open applications</Button></Link>}
        />
      ) : (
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
                <div className="space-y-8">{messages.map((m) => <OutreachCard key={m.id} message={m} />)}</div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
