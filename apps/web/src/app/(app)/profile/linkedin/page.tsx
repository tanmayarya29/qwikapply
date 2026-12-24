'use client';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { PageHeader } from '@/components/ui/card';
import { LinkedInProfile } from '@/components/app/linkedin-profile';

export default function LinkedInProfilePage() {
  return (
    <>
      <Link href="/profile" className="mb-3 inline-flex items-center gap-1 text-sm text-primary underline">
        <ChevronLeft className="size-4" aria-hidden />Back to Profile
      </Link>
      <PageHeader title="Your LinkedIn profile" description="Text to copy, written from your resume and the jobs you matched. You make every change on LinkedIn yourself." />
      <LinkedInProfile />
    </>
  );
}
