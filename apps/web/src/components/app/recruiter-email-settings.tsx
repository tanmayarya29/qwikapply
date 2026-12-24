'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { rangeError } from '@/lib/automation-controls';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { SwitchRow } from '@/components/ui/form';
import { ConfirmDialog } from './confirm-dialog';
import { NumberField } from './automation-controls';

const CAP = { min: 1, max: 20 };

export function RecruiterEmailSettingsCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.recruiterEmailSettings, queryFn: api.recruiterEmails.settings });
  const gmail = useQuery({ queryKey: keys.gmail, queryFn: api.gmail.status });
  const [cap, setCap] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const save = useMutation({
    mutationFn: api.recruiterEmails.updateSettings,
    onSuccess: (d) => {
      qc.setQueryData(keys.recruiterEmailSettings, d);
      qc.invalidateQueries({ queryKey: keys.recruiterEmails });
      setCap(null);
      toast.success('Saved.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const allow = useMutation({
    mutationFn: () => api.gmail.auth(true),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-28" />;
  if (q.isError || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const s = q.data;
  const value = cap ?? s.dailyCap;
  return (
    <Card className="space-y-4 p-4">
      {s.canSend || s.enabled ? (
        <SwitchRow
          title={`Send emails from ${s.mailbox ?? 'your Gmail'}`}
          description="Follow-ups stop when the person replies or asks you to stop. Turning this off cancels everything that is waiting."
          checked={s.enabled}
          onCheckedChange={(enabled) => save.mutate({ enabled })}
        />
      ) : (
        <div className="space-y-3 text-sm">
          {gmail.data?.googleSignIn ? (
            <>
              <p>{s.mailbox ? `We can read ${s.mailbox} but not send from it.` : 'Emails go out from your own Gmail account.'} Google will ask you to allow sending. Nothing is sent until you turn this on.</p>
              <Button onClick={() => allow.mutate()} loading={allow.isPending}>Allow sending from Gmail</Button>
            </>
          ) : (
            <p>Emails go out from your own Gmail account. <Link href="/connections#email" className="text-primary underline">Connect Gmail first</Link>. Nothing is sent until you turn this on.</p>
          )}
        </div>
      )}
      {s.enabled && (
        <div className="space-y-2 border-t border-border pt-4">
          <SwitchRow
            title="Send referral emails automatically"
            description={
              s.autoSend
                ? 'On. We write to the hiring address in the posting for jobs you applied to and strong matches. You get 30 minutes to read or stop each one.'
                : 'Off. You approve each first email and its follow-ups.'
            }
            checked={s.autoSend}
            onCheckedChange={(on) => (on ? setAsking(true) : save.mutate({ autoSend: false }))}
          />
        </div>
      )}
      {s.enabled && (
        <form noValidate className="space-y-3 border-t border-border pt-4" onSubmit={(e) => { e.preventDefault(); if (!rangeError(value, CAP)) save.mutate({ dailyCap: value }); }}>
          <NumberField id="recruiterEmailCap" label="Emails per day" hint="Follow-ups count too. A few personal emails work better than many." value={value} onChange={setCap} range={CAP} />
          <Button type="submit" loading={save.isPending} disabled={value === s.dailyCap || !!rangeError(value, CAP)}>Save</Button>
        </form>
      )}
      {s.enabled && s.testOnly && <p role="note" className="rounded-lg bg-accent p-3 text-sm">Emails only go to our test addresses for now. They reach real people after you turn on automatic sending once.</p>}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Send referral emails without asking you?"
        description={`They go out from ${s.mailbox ?? 'your Gmail'} to real people, up to ${s.dailyCap} a day with follow-ups, Monday to Friday from 9 to 5. We only use addresses the posting gives for hiring, and we attach your resume. Jobs in Germany and the UAE are left to you, because the rules on unasked-for email are strict there. If they don’t reply, up to two follow-ups go out.`}
        confirmLabel="Turn on"
        tone="primary"
        loading={save.isPending}
        onConfirm={() => save.mutate({ autoSend: true }, { onSettled: () => setAsking(false) })}
      />
    </Card>
  );
}
