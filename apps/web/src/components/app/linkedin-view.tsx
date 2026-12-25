'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, type Application } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Card, ErrorState, Skeleton, StatusBadge } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Sheet } from '@/components/ui/sheet';
import { tabIds, Tabs } from '@/components/ui/tabs';
import { ApplicationDetail } from './application-detail';
import { EasyApplySettings } from './easy-apply-section';
import { JobSearchLinks } from './job-search-links';
import { LinkedInDiscoverPanel } from './linkedin-discover';
import { LinkedInProfile } from './linkedin-profile';
import { PeopleYouKnow } from './people-you-know';
import { OutreachList } from './outreach-list';

export const LINKEDIN_TABS = [
  { id: 'jobs', label: 'Find jobs' },
  { id: 'easy-apply', label: 'Easy Apply' },
  { id: 'people', label: 'People you know' },
  { id: 'messages', label: 'Messages' },
  { id: 'profile', label: 'Profile' },
] as const;
export type LinkedInTab = (typeof LINKEDIN_TABS)[number]['id'];

export const toLinkedInTab = (v: string | null): LinkedInTab => LINKEDIN_TABS.find((t) => t.id === v)?.id ?? 'jobs';

const started = (a: Application) => new Date(a.easyApplyStartedAt!).getTime();

function FindJobs({ onTurnOn }: { onTurnOn: () => void }) {
  const prefs = useQuery({ queryKey: keys.preferences, queryFn: api.preferences.get });
  return (
    <div className="space-y-10">
      <LinkedInDiscoverPanel onTurnOn={onTurnOn} />
      {prefs.isLoading && <Skeleton className="h-40" />}
      {prefs.isError && <ErrorState message={errorMessage(prefs.error)} onRetry={() => prefs.refetch()} />}
      {prefs.data &&
        (prefs.data.roles.length ? (
          <JobSearchLinks linkedInOnly roles={prefs.data.roles} places={prefs.data.locations} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Add the roles you want in <Link href="/settings" className="text-primary underline">Settings</Link> to get ready-made searches.
          </p>
        ))}
    </div>
  );
}

function EasyApplyHistory() {
  const [open, setOpen] = useState<Application | null>(null);
  const q = useQuery({ queryKey: keys.applications, queryFn: () => api.applications.list() });
  const forms = (q.data ?? []).filter((a) => a.easyApplyStartedAt).sort((a, b) => started(b) - started(a));
  return (
    <section aria-labelledby="easy-apply-history">
      <h2 id="easy-apply-history" className="mb-3 text-lg font-semibold">Forms filled so far</h2>
      {q.isLoading ? (
        <Skeleton className="h-24" />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : !forms.length ? (
        <p className="max-w-prose text-sm text-muted-foreground">None yet. With Easy Apply on, open a job on LinkedIn and press “Fill this form”.</p>
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {forms.map((a) => (
              <li key={a.id}>
                <button type="button" aria-haspopup="dialog" onClick={() => setOpen(a)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-4 py-3 text-left hover:bg-muted">
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block font-medium">{a.job.title}</span>
                    <span className="block text-sm text-muted-foreground">{a.job.company.name}</span>
                  </span>
                  <span className="text-sm text-muted-foreground">{timeAgo(a.easyApplyStartedAt!)}</span>
                  <StatusBadge status={a.status} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.job.title ?? ''} description={open?.job.company.name} size="lg">
        {open && <ApplicationDetail id={open.id} onClose={() => setOpen(null)} />}
      </Sheet>
    </section>
  );
}

function Messages() {
  const [status, setStatus] = useState<'draft' | 'sent'>('draft');
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-muted-foreground">
        Written every morning for up to 5 of your best new jobs, starting with companies where you know someone. Copy one, send it on LinkedIn yourself, then mark it as sent. Emails to recruiters are in <Link href="/outreach" className="text-primary underline">Referrals</Link>.
      </p>
      <div className="mb-4 flex items-center gap-2">
        <label htmlFor="linkedin-messages" className="text-sm font-medium">Show</label>
        <Select id="linkedin-messages" className="w-auto" value={status} onChange={(e) => setStatus(e.target.value as 'draft' | 'sent')}>
          <option value="draft">To send</option>
          <option value="sent">Sent</option>
        </Select>
      </div>
      <OutreachList status={status} />
    </>
  );
}

function ProfileTab() {
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-muted-foreground">Text to copy, written from your resume and the jobs you matched. You make every change on LinkedIn yourself.</p>
      <LinkedInProfile />
    </>
  );
}

/** Everything LinkedIn in one place. We never open or read LinkedIn from here: the user does that. */
export function LinkedInView({ tab, onTab, turnOn = false }: { tab: LinkedInTab; onTab: (tab: LinkedInTab) => void; turnOn?: boolean }) {
  // "Discover and apply" was pressed while Easy Apply is off: show its warning straight away.
  const [asking, setAsking] = useState(turnOn);
  const drafts = useQuery({ queryKey: keys.outreach, queryFn: () => api.outreach.list() });
  const toSend = drafts.data?.filter((m) => m.status === 'draft').length;
  const ids = tabIds('linkedin', tab);
  return (
    <>
      <Tabs
        label="LinkedIn"
        idPrefix="linkedin"
        value={tab}
        onChange={(id) => {
          setAsking(false);
          onTab(toLinkedInTab(id));
        }}
        tabs={LINKEDIN_TABS.map((t) => (t.id === 'messages' && toSend ? { ...t, count: toSend } : t))}
        className="mb-6"
      />
      <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab}>
        {tab === 'jobs' && (
          <FindJobs
            onTurnOn={() => {
              setAsking(true);
              onTab('easy-apply');
            }}
          />
        )}
        {tab === 'easy-apply' && <div className="space-y-10"><EasyApplySettings ask={asking} onTurnedOn={asking ? () => onTab('jobs') : undefined} /><EasyApplyHistory /></div>}
        {tab === 'people' && <PeopleYouKnow />}
        {tab === 'messages' && <Messages />}
        {tab === 'profile' && <ProfileTab />}
      </div>
    </>
  );
}
