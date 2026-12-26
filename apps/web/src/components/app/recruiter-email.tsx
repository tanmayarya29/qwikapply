'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Send } from 'lucide-react';
import { toast } from 'sonner';
import { api, type RecruiterEmail, type RecruiterEmailUpdate } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { ConfirmDialog } from './confirm-dialog';

const STOPPED: Record<NonNullable<RecruiterEmail['stopReason']>, string> = {
  by_you: 'You stopped the follow-ups.',
  opted_out: 'They asked you to stop, so you won’t write to them again.',
  bounced: 'The address doesn’t work.',
  auto_reply: 'An automatic reply came back, so the follow-ups stopped. Read it in your Gmail.',
  no_reply: 'No reply. We’ve stopped here.',
  job_closed: 'The job closed, so the follow-ups stopped.',
  excluded: 'This company is on your excluded companies list, so nothing is sent to it.',
  application_over: 'This application moved on, so the follow-ups stopped.',
  blocked: 'You can’t write to this address again.',
};

const day = (d: string | Date) => new Date(d).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });

/** Where this email stands, in one sentence. */
export function progress(e: RecruiterEmail): string {
  const last = e.lastSentAt ? ` Last sent ${timeAgo(e.lastSentAt)}.` : '';
  if (e.status === 'approved') {
    const due = e.nextSendAt ? new Date(e.nextSendAt) : null;
    return due && due.getTime() > Date.now()
      ? `Goes out after ${due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, in working hours, unless you stop it.`
      : e.auto ? 'Goes out in the next working hours, unless you stop it.' : 'Goes out within a few minutes.';
  }
  if (e.status === 'replied') return 'They replied. Answer them in your Gmail.';
  if (e.status === 'stopped') return STOPPED[e.stopReason ?? 'by_you'] + last;
  if (e.status === 'failed') {
    return e.error === 'unsure'
      ? 'This may or may not have gone out. Look in your Gmail sent folder. We won’t send it again.'
      : 'Gmail didn’t send this. Nothing went out.';
  }
  if (e.status === 'active') {
    return e.nextSendAt ? `Sent, no reply yet. Follow-up ${e.sentCount} goes out around ${day(e.nextSendAt)}, unless they reply.` : `Sent, no reply yet. No more follow-ups.${last}`;
  }
  return '';
}

function useEmailAction<T>(fn: () => Promise<T>, done?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.recruiterEmails });
      if (done) toast.success(done);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** A draft shows every word that will go out. Approving it sends the first email and allows the follow-ups. */
export function RecruiterEmailCard({ email }: { email: RecruiterEmail }) {
  const [subject, setSubject] = useState(email.subject);
  const [body, setBody] = useState(email.body);
  const [followUps, setFollowUps] = useState(email.followUps);
  const [attachResume, setAttach] = useState(email.attachResume);
  const [asking, setAsking] = useState(false);
  const id = `email-${email.id}`;
  const draft = email.status === 'draft';
  const edits: RecruiterEmailUpdate = {
    ...(subject !== email.subject ? { subject } : {}),
    ...(body !== email.body ? { body } : {}),
    ...(JSON.stringify(followUps) !== JSON.stringify(email.followUps) ? { followUps } : {}),
    ...(attachResume !== email.attachResume ? { attachResume } : {}),
  };
  const dirty = Object.keys(edits).length > 0;
  const complete = !!subject.trim() && !!body.trim() && followUps.every((f) => !!f.trim());
  const save = useEmailAction(() => api.recruiterEmails.update(email.id, edits), 'Draft saved.');
  const approve = useEmailAction(async () => {
    try {
      if (dirty && draft) await api.recruiterEmails.update(email.id, edits);
      return await api.recruiterEmails.approve(email.id);
    } finally {
      setAsking(false);
    }
  }, 'Approved. It goes out within a few minutes.');
  const stop = useEmailAction(() => api.recruiterEmails.stop(email.id), email.status === 'approved' ? 'Not sent. It’s a draft again.' : 'No more follow-ups.');
  const discard = useEmailAction(() => api.recruiterEmails.discard(email.id));
  const n = followUps.length;

  if (!draft) {
    return (
      <div className="space-y-2">
        <h4 className="break-all text-sm font-semibold">{email.toEmail}</h4>
        {email.auto && <p className="text-xs text-muted-foreground">Written and sent automatically, because you turned that on.</p>}
        <p className="text-sm">{progress(email)}</p>
        <details className="text-sm">
          <summary className="min-h-9 cursor-pointer content-center text-primary">Read the email</summary>
          <div className="mt-2 space-y-3 rounded-lg bg-muted p-3">
            <p className="font-medium">{email.subject}</p>
            <p className="whitespace-pre-wrap">{email.body}</p>
            {email.followUps.slice(0, email.status === 'active' ? undefined : Math.max(0, email.sentCount - 1)).map((f, i) => (
              <div key={i} className="border-t border-border pt-3"><p className="font-medium">Follow-up {i + 1}</p><p className="whitespace-pre-wrap">{f}</p></div>
            ))}
          </div>
        </details>
        <div className="flex flex-wrap gap-2">
          {email.status === 'approved' && <Button variant="outline" size="sm" onClick={() => stop.mutate()} loading={stop.isPending}>Don’t send it</Button>}
          {email.status === 'active' && email.nextSendAt && <Button variant="outline" size="sm" onClick={() => stop.mutate()} loading={stop.isPending}>Stop follow-ups</Button>}
          {email.status === 'failed' && email.error === 'refused' && <Button size="sm" onClick={() => approve.mutate()} loading={approve.isPending}>Try again</Button>}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h4 className="break-all text-sm font-semibold">To {email.toEmail}</h4>
        <p className="text-xs text-muted-foreground">{email.addressSource === 'posting' ? 'This address is in the job posting.' : email.addressSource === 'site' ? 'This address is on the company’s own site.' : 'You added this address.'}</p>
      </div>
      <Field label="Subject" htmlFor={`${id}-subject`}><Input id={`${id}-subject`} maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label="Email" htmlFor={`${id}-body`}><Textarea id={`${id}-body`} rows={11} maxLength={3000} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      {followUps.map((f, i) => (
        <div key={i} className="space-y-1">
          <Field label={i === 0 ? 'Follow-up after about 5 days' : 'Last follow-up, about 7 days later'} htmlFor={`${id}-f${i}`}>
            <Textarea id={`${id}-f${i}`} rows={6} maxLength={3000} value={f} onChange={(e) => setFollowUps(followUps.map((x, k) => (k === i ? e.target.value : x)))} />
          </Field>
          {i === n - 1 && <Button variant="ghost" size="sm" onClick={() => setFollowUps(followUps.slice(0, -1))}>Remove this follow-up</Button>}
        </div>
      ))}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={attachResume} onChange={(e) => setAttach(e.target.checked)} />Attach my resume to the first email
      </label>
      <p className="text-xs text-muted-foreground">We add this line to the end of every email: {email.optOut}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setAsking(true)} disabled={!complete}><Send className="size-4" aria-hidden />Approve and send</Button>
        <Button variant="outline" size="sm" onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty || !complete}>Save draft</Button>
        <Button variant="ghost" size="sm" onClick={() => discard.mutate()} loading={discard.isPending}>Delete draft</Button>
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Send this to ${email.toEmail}?`}
        description={n ? `It goes out from your Gmail within a few minutes. If they don’t reply, ${n === 1 ? 'the follow-up goes' : 'the two follow-ups go'} out on ${n === 1 ? 'its' : 'their'} own. You can stop at any time.` : 'It goes out from your Gmail within a few minutes. There are no follow-ups.'}
        confirmLabel="Approve and send"
        tone="primary"
        loading={approve.isPending}
        onConfirm={() => approve.mutate()}
      />
    </div>
  );
}

function NewEmail({ applicationId, used, sendNow }: { applicationId: string; used: string[]; sendNow: boolean }) {
  const found = useQuery({ queryKey: [...keys.recruiterEmails, 'addresses', applicationId], queryFn: () => api.recruiterEmails.addresses(applicationId) });
  const [address, setAddress] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<RecruiterEmail['purpose']>(sendNow ? 'referral' : 'interest');
  const published = (found.data ?? []).filter((a) => !used.includes(a.email));
  const to = address ?? published[0]?.email ?? '';
  const context = published.find((a) => a.email === to)?.context;
  const create = useEmailAction(async () => {
    const email = await api.recruiterEmails.create(applicationId, to.trim(), purpose);
    if (sendNow && email.status === 'draft') await api.recruiterEmails.approve(email.id);
    setAddress(null);
  }, sendNow ? 'Written. It goes out within a few minutes.' : undefined);
  if (found.isLoading) return <Skeleton className="h-24" />;
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
        <Field label="Work email address" htmlFor="recruiter-to" hint={context ? `From the posting: “${context}”` : 'The posting gives no hiring address. Use one the person gave you or published for this. We don’t guess addresses.'}>
          <Input id="recruiter-to" type="email" required list="recruiter-found" autoComplete="off" value={to} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label="What to ask" htmlFor="recruiter-purpose">
          <Select id="recruiter-purpose" className="w-full sm:w-auto" value={purpose} onChange={(e) => setPurpose(e.target.value as RecruiterEmail['purpose'])}>
            <option value="interest">Is the role open?</option>
            <option value="referral">Would you refer me?</option>
          </Select>
        </Field>
      </div>
      <datalist id="recruiter-found">{published.map((a) => <option key={a.email} value={a.email} />)}</datalist>
      <Button type="submit" variant="outline" loading={create.isPending} disabled={!to.trim()}>{sendNow ? 'Write and send' : 'Write a draft'}</Button>
    </form>
  );
}

/** Emails about one application, under its messages. */
export function RecruiterEmailPanel({ applicationId }: { applicationId: string }) {
  const settings = useQuery({ queryKey: keys.recruiterEmailSettings, queryFn: api.recruiterEmails.settings });
  const q = useQuery({ queryKey: [...keys.recruiterEmails, applicationId], queryFn: () => api.recruiterEmails.list(applicationId) });
  return (
    <section aria-labelledby="recruiter-email-heading" className="space-y-4 border-t border-border pt-6">
      <h3 id="recruiter-email-heading" className="text-sm font-semibold">Email the hiring team</h3>
      {settings.isLoading || q.isLoading ? (
        <Skeleton className="h-24" />
      ) : settings.isError || q.isError ? (
        <p role="alert" className="text-sm text-danger">{errorMessage(settings.error ?? q.error)}</p>
      ) : (
        <>
          {!settings.data!.enabled && (
            <p className="text-sm text-muted-foreground">Emails to recruiters are off. You can write a draft now, and <Link href="/settings#recruiter-emails" className="text-primary underline">turn them on in Settings</Link> to send it.</p>
          )}
          {q.data!.map((e) => <RecruiterEmailCard key={e.id} email={e} />)}
          <NewEmail applicationId={applicationId} used={q.data!.map((e) => e.toEmail)} sendNow={settings.data!.autoSend} />
        </>
      )}
    </section>
  );
}

/** Every email, for the Referrals page. */
export function RecruiterEmailList() {
  const q = useQuery({ queryKey: keys.recruiterEmails, queryFn: () => api.recruiterEmails.list() });
  if (q.isLoading) return <Skeleton className="h-56" />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  if (!q.data!.length) {
    return <EmptyState icon={Mail} title="No emails yet" description="Open an application and choose Referral to email its hiring team." action={<Link href="/applications"><Button>Open applications</Button></Link>} />;
  }
  return (
    <ul className="space-y-4">
      {q.data!.map((e) => (
        <li key={e.id}>
          <Card className="space-y-3 p-4">
            <div><h2 className="font-semibold leading-snug">{e.job.title}</h2><p className="text-sm text-muted-foreground">{e.job.company}</p></div>
            <RecruiterEmailCard email={e} />
          </Card>
        </li>
      ))}
    </ul>
  );
}
