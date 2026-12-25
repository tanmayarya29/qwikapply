'use client';
import { type ReactNode, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, type Application } from '@/lib/api';
import { jobSearches } from '@/lib/job-searches';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Card, ErrorState, Skeleton, StatusBadge } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Sheet } from '@/components/ui/sheet';
import { tabIds, Tabs } from '@/components/ui/tabs';
import { ApplicationDetail } from './application-detail';
import { EasyApplySettings } from './easy-apply-section';
import { useConnectionsSummary } from './connections-upload';
import { Links } from './job-search-links';
import { LinkedInDiscoverPanel } from './linkedin-discover';
import { LinkedInPosts } from './linkedin-posts';
import { LinkedInProfile } from './linkedin-profile';
import { PeopleYouKnow } from './people-you-know';
import { OutreachList } from './outreach-list';

export const LINKEDIN_TABS = [
  { id: 'todo', label: 'To do' },
  { id: 'easy-apply', label: 'Easy Apply' },
  { id: 'profile', label: 'Profile' },
] as const;
export type LinkedInTab = (typeof LINKEDIN_TABS)[number]['id'];

export const toLinkedInTab = (v: string | null): LinkedInTab => LINKEDIN_TABS.find((t) => t.id === v)?.id ?? 'todo';

const started = (a: Application) => new Date(a.easyApplyStartedAt!).getTime();

function Step({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-t border-border pt-8 first:border-t-0 first:pt-0">
      <h2 id={id} className="mb-4 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

type PeopleShown = 'draft' | 'known' | 'sent';

function People() {
  const [show, setShow] = useState<PeopleShown>('draft');
  const connections = useConnectionsSummary();
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-muted-foreground">
        We write the messages, you send them on LinkedIn and mark them as sent. Up to 5 new jobs are added each morning, one per company. Emails that went out are in <Link href="/outreach?show=emails" className="text-primary underline">Referrals</Link>.
      </p>
      {connections.data && !connections.data.people && (
        <p className="mb-4 max-w-prose rounded-lg bg-accent p-3 text-sm">
          <Link href="/connections#linkedin" className="font-medium text-primary underline">Add your LinkedIn connections</Link> to see who you already know at each company. A referral from them counts most.
        </p>
      )}
      <div className="mb-4 flex items-center gap-2">
        <label htmlFor="linkedin-people-shown" className="text-sm font-medium">Show</label>
        <Select id="linkedin-people-shown" className="w-auto" value={show} onChange={(e) => setShow(e.target.value as PeopleShown)}>
          <option value="draft">To send</option>
          <option value="known">Jobs where you know someone</option>
          <option value="sent">Sent</option>
        </Select>
      </div>
      {show === 'known' ? <PeopleYouKnow /> : <OutreachList key={show} status={show} />}
    </>
  );
}

function ToDo({ onTurnOn }: { onTurnOn: () => void }) {
  const prefs = useQuery({ queryKey: keys.preferences, queryFn: api.preferences.get });
  const searches = prefs.data ? jobSearches(prefs.data.roles, prefs.data.locations).jobs : [];
  return (
    <div className="space-y-8">
      <Step id="linkedin-jobs" title="Jobs to apply to">
        <LinkedInDiscoverPanel onTurnOn={onTurnOn} />
        {!!searches.length && (
          <details className="mt-4 text-sm">
            <summary className="min-h-9 cursor-pointer content-center text-primary">Search by role instead</summary>
            <div className="mt-2"><Links title="Posted in the last 24 hours" items={searches} /></div>
          </details>
        )}
      </Step>
      <Step id="linkedin-people" title="People to message"><People /></Step>
      <Step id="linkedin-posts" title="Posts about open roles"><LinkedInPosts /></Step>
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
        tabs={[...LINKEDIN_TABS]}
        className="mb-6"
      />
      <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab}>
        {tab === 'todo' && (
          <ToDo
            onTurnOn={() => {
              setAsking(true);
              onTab('easy-apply');
            }}
          />
        )}
        {tab === 'easy-apply' && <div className="space-y-10"><EasyApplySettings ask={asking} onTurnedOn={asking ? () => onTab('todo') : undefined} /><EasyApplyHistory /></div>}
        {tab === 'profile' && <ProfileTab />}
      </div>
    </>
  );
}
