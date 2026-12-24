'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, type Application } from '@/lib/api';
import { errorMessage, keys, useKnownPeople } from '@/lib/queries';
import { Card, ErrorState, Skeleton, StatusBadge } from '@/components/ui/card';
import { Sheet } from '@/components/ui/sheet';
import { ApplicationDetail } from './application-detail';
import { ConnectionsUpload, useConnectionsSummary } from './connections-upload';
import { KnownPeopleBadge } from './known-people';

const OVER = ['rejected', 'withdrawn', 'skipped'];

/** The user's jobs at companies where they know someone, best match first. */
export function PeopleYouKnow() {
  const [open, setOpen] = useState<Application | null>(null);
  const summary = useConnectionsSummary();
  const known = useKnownPeople();
  const q = useQuery({ queryKey: keys.applications, queryFn: () => api.applications.list() });
  if (summary.isLoading || q.isLoading) return <Skeleton className="h-40" />;
  if (summary.isError || q.isError) return <ErrorState message={errorMessage(summary.error ?? q.error)} onRetry={() => { void summary.refetch(); void q.refetch(); }} />;
  if (!summary.data!.people) return <div className="max-w-prose"><ConnectionsUpload /></div>;
  const sure = (a: Application) => Number((known.get(a.job.company.name)?.people ?? 0) > 0);
  const jobs = q.data!
    .filter((a) => known.has(a.job.company.name) && !OVER.includes(a.status))
    .sort((a, b) => sure(b) - sure(a) || (b.matchScore ?? 0) - (a.matchScore ?? 0));
  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-muted-foreground">
        Jobs at companies where one of your {summary.data!.people.toLocaleString()} connections works. Open one to ask them for a referral. <Link href="/connections#linkedin" className="text-primary underline">Update your connections</Link>
      </p>
      {!jobs.length ? (
        <p className="text-sm">None of your current jobs is at a company where you know someone.</p>
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {jobs.map((a) => (
              <li key={a.id}>
                <button type="button" aria-haspopup="dialog" onClick={() => setOpen(a)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-4 py-3 text-left hover:bg-muted">
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block font-medium">{a.job.title}</span>
                    <span className="block text-sm text-muted-foreground">{a.job.company.name}</span>
                  </span>
                  <KnownPeopleBadge company={a.job.company.name} />
                  <StatusBadge status={a.status} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.job.title ?? ''} description={open?.job.company.name} size="lg">
        {open && <ApplicationDetail id={open.id} initialTab="referral" onClose={() => setOpen(null)} />}
      </Sheet>
    </>
  );
}
