'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader, Skeleton } from '@/components/ui/card';
import { Tabs, tabIds } from '@/components/ui/tabs';
import { GovDetails } from '@/components/app/gov-details';
import { GovDocuments } from '@/components/app/gov-documents';
import { GovFind, GovMine } from '@/components/app/gov-find';

const TABS = [
  { id: 'find', label: 'Find', view: GovFind },
  { id: 'mine', label: 'My applications', view: GovMine },
  { id: 'documents', label: 'Documents', view: GovDocuments },
  { id: 'details', label: 'My details', view: GovDetails },
];

function View() {
  const wanted = useSearchParams().get('tab');
  const tab = TABS.find((t) => t.id === wanted) ?? TABS[0];
  const ids = tabIds('gov', tab.id);
  return (
    <>
      <Tabs label="Government jobs" idPrefix="gov" tabs={TABS} value={tab.id} onChange={(t) => window.history.replaceState(null, '', t === 'find' ? '/gov-jobs' : `/gov-jobs?tab=${t}`)} className="mb-5" />
      <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab}>
        <tab.view />
      </div>
    </>
  );
}

export default function GovJobsPage() {
  return (
    <>
      <PageHeader title="Government jobs" description="Open posts from official sites in India, with last dates and eligibility, and your documents ready for the form." />
      <Suspense fallback={<Skeleton className="h-64" />}>
        <View />
      </Suspense>
    </>
  );
}
