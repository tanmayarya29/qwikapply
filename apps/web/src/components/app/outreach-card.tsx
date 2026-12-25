'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { api, type Outreach, type OutreachUpdate } from '@/lib/api';
import { peopleSearchUrl } from '@/lib/job-searches';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/card';
import { Textarea } from '@/components/ui/form';

export const KIND_TITLE: Record<Outreach['kind'], string> = { connection: 'Connection request', referral: 'Referral request', fit: 'Message to the hiring team' };

export const KIND_HINT: Record<Outreach['kind'], string> = {
  connection: 'Goes with “Connect”, so it has to be short. Start here if you don’t know anyone yet.',
  referral: 'For someone who works there and is connected to you.',
  fit: 'For a recruiter, the hiring manager or whoever wrote the post.',
};

/** You connect first, then ask. */
const ORDER: Outreach['kind'][] = ['connection', 'referral', 'fit'];
export const byKind = (a: Outreach, b: Outreach) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind);

/** One message the user sends personally: edit, copy and open LinkedIn, then mark it as sent. */
export function OutreachCard({ message, dismissable = true }: { message: Outreach; /** False where one button sets aside every message about the job. */ dismissable?: boolean }) {
  const qc = useQueryClient();
  const [text, setText] = useState(message.text);
  const id = `outreach-${message.id}`;
  const left = message.maxLength - text.length;
  const update = useMutation({
    mutationFn: (data: OutreachUpdate) => api.outreach.update(message.id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.outreach });
      qc.invalidateQueries({ queryKey: keys.applications });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveEdit = () => {
    if (text.trim() && text !== message.text && left >= 0) update.mutate({ text });
  };
  const { company, fromPost, url } = message.job;
  // The link opens by itself; only the copy can fail.
  const copy = () => {
    navigator.clipboard.writeText(text).then(
      () => toast.success('Message copied. Paste it on LinkedIn and send it.'),
      () => toast.error('Couldn’t copy. Select the text and copy it instead.'),
    );
  };
  const sent = message.status === 'sent' || message.status === 'replied';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">{KIND_TITLE[message.kind]}</label>
        {sent && message.sentAt && (
          <p className="text-sm text-muted-foreground">
            {message.status === 'replied' ? 'They replied. ' : ''}Sent {timeAgo(message.sentAt)}
          </p>
        )}
      </div>
      <Textarea
        id={id}
        rows={message.kind === 'connection' ? 3 : 9}
        value={text}
        readOnly={sent}
        aria-invalid={left < 0}
        aria-describedby={`${id}-count`}
        onChange={(e) => setText(e.target.value)}
        onBlur={saveEdit}
      />
      <p id={`${id}-count`} className={left < 0 ? 'text-xs text-danger' : 'text-xs text-muted-foreground'}>
        {left < 0 ? `${-left} characters too long` : `${left} characters left`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {!sent && (
          <a href={fromPost ? url : peopleSearchUrl(company)} target="_blank" rel="noopener noreferrer" onClick={copy} className={buttonVariants({ size: 'sm' })}>
            <Copy className="size-4" aria-hidden />{fromPost ? 'Copy and open the post' : `Copy and find people at ${company}`}<span className="sr-only"> (opens LinkedIn in a new tab)</span>
          </a>
        )}
        {!sent && (
          <Button variant="outline" size="sm" onClick={() => update.mutate({ status: 'sent', ...(text !== message.text ? { text } : {}) })} loading={update.isPending} disabled={left < 0 || !text.trim()}>
            <Check className="size-4" aria-hidden />I’ve sent it
          </Button>
        )}
        {message.status === 'sent' && <Button variant="outline" size="sm" onClick={() => update.mutate({ status: 'replied' })} loading={update.isPending}>They replied</Button>}
        {!sent && dismissable && <Button variant="ghost" size="sm" onClick={() => update.mutate({ status: 'dismissed' })} disabled={update.isPending}>Not this one</Button>}
      </div>
    </div>
  );
}

/** The "Referral" tab of one application. */
export function OutreachPanel({ applicationId }: { applicationId: string }) {
  const qc = useQueryClient();
  const key = [...keys.outreach, applicationId];
  const q = useQuery({ queryKey: key, queryFn: () => api.outreach.list(applicationId) });
  const create = useMutation({
    mutationFn: async () => {
      await api.outreach.create(applicationId, 'connection');
      await api.outreach.create(applicationId, 'referral');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.outreach }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-24" />;
  if (q.isError) return <p role="alert" className="text-sm text-danger">{errorMessage(q.error)}</p>;
  const messages = q.data!.filter((m) => m.status !== 'dismissed').sort(byKind);
  if (!messages.length) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Someone inside the company can put your application in front of the team. We’ll draft what to say, and you send it.</p>
        {!q.data!.length && <Button onClick={() => create.mutate()} loading={create.isPending}>Draft the messages</Button>}
        {!!q.data!.length && q.data!.map((m) => <DismissedRow key={m.id} message={m} />)}
      </div>
    );
  }
  return <div className="space-y-8">{messages.map((m) => <OutreachCard key={m.id} message={m} />)}</div>;
}

function DismissedRow({ message }: { message: Outreach }) {
  const qc = useQueryClient();
  const restore = useMutation({
    mutationFn: () => api.outreach.update(message.id, { status: 'draft' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.outreach }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return <Button variant="outline" size="sm" className="mr-2" onClick={() => restore.mutate()} loading={restore.isPending}>Bring back the {KIND_TITLE[message.kind].toLowerCase()}</Button>;
}
