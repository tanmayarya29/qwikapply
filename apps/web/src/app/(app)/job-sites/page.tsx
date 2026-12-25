'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader, Skeleton } from '@/components/ui/card';
import { JobSitesView, toJobSite } from '@/components/app/job-sites-view';

function View() {
  const site = toJobSite(useSearchParams().get('site'));
  return <JobSitesView site={site} onSite={(s) => window.history.replaceState(null, '', s === 'instahyre' ? '/job-sites' : `/job-sites?site=${s}`)} />;
}

export default function JobSitesPage() {
  return (
    <>
      <PageHeader title="Job sites" description="Jobs that Instahyre, Naukri and Foundit send you, and a check of your profile on each." />
      <Suspense fallback={<Skeleton className="h-64" />}>
        <View />
      </Suspense>
    </>
  );
}
