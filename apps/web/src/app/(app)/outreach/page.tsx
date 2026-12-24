'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { OutreachList } from '@/components/app/outreach-list';
import { RecruiterEmailList } from '@/components/app/recruiter-email';

type View = 'draft' | 'sent' | 'emails';

const toView = (v: string | null): View => (v === 'sent' || v === 'emails' ? v : 'draft');

function Messages() {
  const view = toView(useSearchParams().get('show'));
  const setView = (v: View) => window.history.replaceState(null, '', v === 'draft' ? '/outreach' : `/outreach?show=${v}`);

  return (
    <>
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
      ) : (
        <OutreachList status={view} />
      )}
    </>
  );
}

export default function OutreachPage() {
  return (
    <>
      <PageHeader title="Referrals" description="Each morning we draft LinkedIn messages for your best new jobs, and you send them. Emails go out from your Gmail." />
      <Suspense fallback={<Skeleton className="h-56" />}>
        <Messages />
      </Suspense>
    </>
  );
}
