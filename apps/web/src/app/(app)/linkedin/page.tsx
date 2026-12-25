'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader, Skeleton } from '@/components/ui/card';
import { LinkedInView, toLinkedInTab } from '@/components/app/linkedin-view';

function View() {
  const params = useSearchParams();
  const tab = toLinkedInTab(params.get('tab'));
  // The address keeps the tab, so a link or a reload opens the same one.
  return <LinkedInView tab={tab} turnOn={params.has('turn-on')} onTab={(t) => window.history.replaceState(null, '', t === 'todo' ? '/linkedin' : `/linkedin?tab=${t}`)} />;
}

export default function LinkedInPage() {
  return (
    <>
      <PageHeader title="LinkedIn" description="Jobs to apply to, people to message and posts to answer, best fit first." />
      <Suspense fallback={<Skeleton className="h-64" />}>
        <View />
      </Suspense>
    </>
  );
}
