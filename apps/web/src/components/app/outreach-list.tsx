'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ExternalLink, Mail, Users } from 'lucide-react';
import { toast } from 'sonner';
import { api, type Outreach } from '@/lib/api';
import { errorMessage, keys, useKnownPeople } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Sheet } from '@/components/ui/sheet';
import { ApplicationDetail } from './application-detail';
import { KnownPeopleBadge, KnownPeoplePanel } from './known-people';
import { byKind, KIND_HINT, KIND_TITLE, OutreachCard } from './outreach-card';
import { ScoreBadge } from './score-badge';

const KINDS: Outreach['kind'][] = ['connection', 'referral', 'fit'];
const FIRST_SHOWN = 5;

/** Messages for the same application belong together. */
function byApplication(messages: Outreach[]): Outreach[][] {
  const groups = new Map<string, Outreach[]>();
  for (const m of messages) groups.set(m.applicationId, [...(groups.get(m.applicationId) ?? []), m]);
  return [...groups.values()].map((g) => g.sort(byKind));
}

function PostingLink({ job }: { job: Outreach['job'] }) {
  return (
    <a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline">
      {job.fromPost ? 'View post' : 'View posting'} <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

/** One job with everything needed to reach someone there. It opens to one message at a time. */
function JobToWriteAbout({ messages, twins, startOpen, onOpenJob }: { messages: Outreach[]; twins: Outreach[]; startOpen: boolean; onOpenJob: () => void }) {
  const qc = useQueryClient();
  const known = useKnownPeople();
  const [open, setOpen] = useState(startOpen);
  const { applicationId, job } = messages[0];
  const drafts = messages.filter((m) => m.status === 'draft');
  const [picked, setPicked] = useState<Outreach['kind'] | null>(null);
  const kind = picked ?? drafts[0].kind;
  const message = messages.find((m) => m.kind === kind);
  const id = `write-${applicationId}`;
  const refresh = () => qc.invalidateQueries({ queryKey: keys.outreach });
  const write = useMutation({ mutationFn: () => api.outreach.create(applicationId, kind), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const skip = useMutation({
    mutationFn: () => Promise.all([...drafts, ...twins].map((m) => api.outreach.update(m.id, { status: 'dismissed' }))),
    onSettled: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <h3>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 rounded-xl p-4 text-left hover:bg-muted">
          <ScoreBadge score={job.matchScore} />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold leading-snug">{job.title}</span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-normal text-muted-foreground">
              {job.company}
              <KnownPeopleBadge company={job.company} />
              {job.fromPost && <Badge>From a post</Badge>}
            </span>
          </span>
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground', open && 'rotate-180')} aria-hidden />
        </button>
      </h3>
      <div id={id}>
        {open && (
          <div className="space-y-5 px-4 pb-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <PostingLink job={job} />
              {job.hiringEmail && <Button variant="outline" size="sm" onClick={onOpenJob}><Mail className="size-4" aria-hidden />Email {job.hiringEmail}</Button>}
            </div>
            {known.has(job.company) && <KnownPeoplePanel applicationId={applicationId} company={job.company} />}
            <div>
              <label htmlFor={`${id}-kind`} className="block text-sm font-medium">What to send</label>
              <Select id={`${id}-kind`} className="mt-1 w-full sm:w-72" aria-describedby={`${id}-hint`} value={kind} onChange={(e) => setPicked(e.target.value as Outreach['kind'])}>
                {KINDS.map((k) => {
                  const sent = messages.some((m) => m.kind === k && m.status !== 'draft');
                  return <option key={k} value={k}>{KIND_TITLE[k]}{sent ? ' (sent)' : ''}</option>;
                })}
              </Select>
              <p id={`${id}-hint`} className="mt-1 text-sm text-muted-foreground">{KIND_HINT[kind]}</p>
            </div>
            {message ? <OutreachCard key={message.id} message={message} dismissable={false} /> : <Button onClick={() => write.mutate()} loading={write.isPending}>Write this message</Button>}
            <Button variant="ghost" size="sm" onClick={() => skip.mutate()} loading={skip.isPending}>Don’t write about this job</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Jobs to write to someone about, best first: companies where the user knows someone, then the best match. Or what was sent. */
export function OutreachList({ status }: { status: 'draft' | 'sent' }) {
  const q = useQuery({ queryKey: keys.outreach, queryFn: () => api.outreach.list() });
  const known = useKnownPeople();
  const [all, setAll] = useState(false);
  const [job, setJob] = useState<Outreach | null>(null);
  if (q.isLoading) return <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-20" />)}</div>;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const messages = q.data ?? [];
  const groups = byApplication(status === 'draft' ? messages : messages.filter((m) => m.status !== 'draft'));
  if (status === 'sent') {
    if (!groups.length) return <EmptyState icon={Users} title="Nothing sent yet" description="Messages you mark as sent are kept here." />;
    return (
      <ul className="space-y-4">
        {groups.map((g) => (
          <li key={g[0].applicationId}>
            <Card className="p-4">
              <h3 className="font-semibold leading-snug">{g[0].job.title}</h3>
              <p className="mb-5 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">{g[0].job.company}<PostingLink job={g[0].job} /></p>
              <div className="space-y-8">{g.map((m) => <OutreachCard key={m.id} message={m} />)}</div>
            </Card>
          </li>
        ))}
      </ul>
    );
  }
  const people = (g: Outreach[]) => Number((known.get(g[0].job.company)?.people ?? 0) > 0);
  const todo = groups
    .filter((g) => g.some((m) => m.status === 'draft'))
    .sort((a, b) => people(b) - people(a) || (b[0].job.matchScore ?? 0) - (a[0].job.matchScore ?? 0));
  // Companies post one role several times; it is one thing to write about.
  const jobKey = (g: Outreach[]) => `${g[0].job.company}|${g[0].job.title}`.toLowerCase();
  const jobs = todo.filter((g, i) => todo.findIndex((o) => jobKey(o) === jobKey(g)) === i);
  if (!todo.length) {
    return (
      <EmptyState
        icon={Users}
        title="Nothing to send"
        description="New drafts arrive each morning. You can also draft one from any application."
        action={<Link href="/applications"><Button>Open applications</Button></Link>}
      />
    );
  }
  return (
    <>
      <ul className="space-y-3">
        {(all ? jobs : jobs.slice(0, FIRST_SHOWN)).map((g, i) => (
          <li key={g[0].applicationId}><JobToWriteAbout messages={g} twins={todo.filter((o) => o !== g && jobKey(o) === jobKey(g)).flat().filter((m) => m.status === 'draft')} startOpen={i === 0} onOpenJob={() => setJob(g[0])} /></li>
        ))}
      </ul>
      {!all && jobs.length > FIRST_SHOWN && <Button variant="ghost" className="mt-3" onClick={() => setAll(true)}>Show all {jobs.length} jobs</Button>}
      <Sheet open={!!job} onOpenChange={(o) => !o && setJob(null)} title={job?.job.title ?? ''} description={job?.job.company} size="lg">
        {job && <ApplicationDetail id={job.applicationId} initialTab="referral" onClose={() => setJob(null)} />}
      </Sheet>
    </>
  );
}
