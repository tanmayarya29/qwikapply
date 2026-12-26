'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type ProfileSite } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { CheckResult } from './profile-check';

/** The user's own profile as the extension read it in their browser: its check, and what it says that the resume does not. */
export function OwnProfile({ site, name }: { site: ProfileSite; name: string }) {
  const qc = useQueryClient();
  const key = ['own-profile', site];
  const q = useQuery({ queryKey: key, queryFn: () => api.profile.site(site), refetchInterval: (query) => (query.state.data?.waiting ? 20_000 : false) });
  const [picked, setPicked] = useState<string[]>([]);
  const change = useMutation({
    mutationFn: (what: 'read' | 'stop' | 'add') => (what === 'read' ? api.profile.readSite(site) : what === 'stop' ? api.profile.stopSite(site) : api.profile.addSkills(site, picked)),
    onSuccess: (d, what) => {
      qc.setQueryData(key, d);
      setPicked([]);
      toast.success(what === 'add' ? 'Added to your resume.' : what === 'stop' ? 'Turned off. What we read is deleted.' : 'We’ll read it within a few minutes. Keep Chrome open.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-32" />;
  if (q.isError || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const { on, waiting, readAt, partial, check, missing } = q.data;

  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="text-lg font-semibold">Your {name} profile</h2>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          {!on
            ? `The extension can open your own profile in your Chrome and check it for you, now and once a week. It changes nothing on ${name}. We keep the text for this check until you turn it off.`
            : waiting
              ? 'Waiting for the extension to read it. This takes a few minutes, with Chrome open and signed in.'
              : `Read ${timeAgo(readAt!)}, and again every week.`}
        </p>
        {partial && !waiting && <p className="mt-1 max-w-prose text-sm">{name} showed only some of your skills, because its tab was in the background. We’ll read them all when you step away and leave this Chrome window in front. Until then the check leaves skills out.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {!waiting && <Button variant={on ? 'outline' : 'primary'} loading={change.isPending && change.variables === 'read'} disabled={change.isPending} onClick={() => change.mutate('read')}>{on ? 'Read it again now' : 'Read my profile'}</Button>}
        {on && <Button variant="ghost" loading={change.isPending && change.variables === 'stop'} disabled={change.isPending} onClick={() => change.mutate('stop')}>Turn off and delete</Button>}
      </div>
      {check?.hasResume && <CheckResult id={`${site}-own-result`} name={name} result={check} />}
      {!!missing?.jobs.length && (
        <section aria-labelledby={`${site}-jobs-missing`}>
          <h3 id={`${site}-jobs-missing`} className="font-semibold">Jobs your resume doesn’t mention</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{missing.jobs.map((j) => <li key={`${j.company}${j.dates}`}>{j.title} at {j.company}, {j.dates}</li>)}</ul>
          <p className="mt-2 text-sm">If they belong there, <Link href="/profile" className="text-primary underline">add them to your resume</Link>.</p>
        </section>
      )}
      {!!missing?.skills.length && (
        <fieldset>
          <legend className="font-semibold">Skills your resume doesn’t mention</legend>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">Tick the ones you have worked with. We use them to match jobs and answer forms. Your uploaded resume file stays as it is.</p>
          <ul className="mt-2 grid gap-x-4 sm:grid-cols-2">
            {missing.skills.map((s) => (
              <li key={s.skill}>
                <label className="flex min-h-9 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 shrink-0" checked={picked.includes(s.skill)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.skill] : p.filter((x) => x !== s.skill)))} />
                  <span className="min-w-0 break-words">{s.skill}{s.jobs > 0 && <span className="text-muted-foreground"> ({s.jobs} of your jobs)</span>}</span>
                </label>
              </li>
            ))}
          </ul>
          <Button className="mt-2" size="sm" disabled={!picked.length || change.isPending} loading={change.isPending && change.variables === 'add'} onClick={() => change.mutate('add')}>Add to my resume</Button>
        </fieldset>
      )}
    </Card>
  );
}
