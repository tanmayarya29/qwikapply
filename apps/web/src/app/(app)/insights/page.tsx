'use client';
import { useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { InsightsView } from '@/components/app/insights-view';

export default function InsightsPage() {
  const q = useQuery({ queryKey: ['insights'], queryFn: api.insights, retry: false });
  const missing = q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 501);
  return (
    <>
      <PageHeader title="Insights" description="What’s working in your search." />
      {q.isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : missing ? (
        <EmptyState icon={BarChart3} title="Insights are coming soon" description="We’re still building this. Check back shortly." />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <InsightsView data={q.data!} />
      )}
    </>
  );
}
