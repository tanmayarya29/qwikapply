'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { PersonalAnswersForm } from '@/components/app/personal-answers-form';

export default function AnswersPage() {
  const q = useQuery({ queryKey: keys.personalAnswers, queryFn: api.personalAnswers.get });
  return (
    <>
      <PageHeader
        title="Answers only you can give"
        description="Job forms ask these again and again. Answer once, and choose what autopilot may use. They are kept encrypted, never sent to an AI service, and you can wipe them at any time."
      />
      {q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : q.data ? (
        <PersonalAnswersForm key={String(q.data.savedAt)} saved={q.data} />
      ) : (
        <Skeleton className="h-96" />
      )}
    </>
  );
}
