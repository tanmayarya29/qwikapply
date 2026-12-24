'use client';
import { useState } from 'react';
import { PageHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { OutreachList } from '@/components/app/outreach-list';
import { RecruiterEmailList } from '@/components/app/recruiter-email';

type View = 'draft' | 'sent' | 'emails';

export default function OutreachPage() {
  const [view, setView] = useState<View>('draft');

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
      ) : (
        <OutreachList status={view} />
      )}
    </>
  );
}
