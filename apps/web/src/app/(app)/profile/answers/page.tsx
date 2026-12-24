'use client';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { PageHeader } from '@/components/ui/card';
import { SavedAnswers } from '@/components/app/saved-answers';

export default function SavedAnswersPage() {
  return (
    <>
      <Link href="/profile" className="mb-3 inline-flex items-center gap-1 text-sm text-primary underline">
        <ChevronLeft className="size-4" aria-hidden />Back to Profile
      </Link>
      <PageHeader title="Saved answers" description="Everything we’ve learned from your answers. Edit anything that’s out of date." />
      <SavedAnswers />
    </>
  );
}
