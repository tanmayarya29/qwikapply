'use client';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChevronRight, FileText, Globe, MessageSquareText, PenLine } from 'lucide-react';
import { api } from '@/lib/api';
import { errorMessage, keys, useResumes } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { ProfileForm } from '@/components/app/profile-form';
import { ResumeUploader } from '@/components/app/resume-uploader';
import { ResumeList } from '@/components/app/resume-list';
import { TailoredResumes } from '@/components/app/tailored-resumes';

export default function ProfilePage() {
  const qc = useQueryClient();
  const resumes = useResumes();
  const prefill = useMutation({
    mutationFn: api.profile.prefill,
    onSuccess: (d) => {
      qc.setQueryData(keys.profile, d);
      toast.success('Filled in blanks from your resume.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <PageHeader title="Profile" description="What we use to apply for you." />

      <section aria-labelledby="resumes" className="mb-10">
        <h2 id="resumes" className="mb-3 text-lg font-semibold">Resumes</h2>
        {resumes.isLoading ? (
          <Skeleton className="h-20" />
        ) : resumes.isError ? (
          <ErrorState message={errorMessage(resumes.error)} onRetry={() => resumes.refetch()} />
        ) : resumes.data!.length === 0 ? (
          <EmptyState icon={FileText} title="Add your resume" description="We read it to match you with jobs and fill in forms." action={<ResumeUploader />} />
        ) : (
          <div className="space-y-3">
            <ResumeList resumes={resumes.data!.filter((r) => r.type !== 'tailored')} />
            <ResumeUploader label="Upload another" />
          </div>
        )}
      </section>

      {resumes.data && <TailoredResumes resumes={resumes.data} />}

      <div className="mb-10 space-y-3">
        {[
          { href: '/profile/answers', icon: MessageSquareText, title: 'Saved answers', text: 'Review and edit the answers we reuse on applications.' },
          { href: '/linkedin?tab=profile', icon: PenLine, title: 'Your LinkedIn profile', text: 'Get a score, what to fix, and text to paste, from your resume.' },
          { href: '/job-sites', icon: Globe, title: 'Your Instahyre, Naukri and Foundit profiles', text: 'The same check for each job site.' },
        ].map(({ href, icon: Icon, title, text }) => (
          <Link key={href} href={href} className="block">
            <Card className="flex items-center gap-3 p-4 transition-colors hover:bg-muted">
              <Icon className="size-5 text-primary" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{title}</p>
                <p className="text-sm text-muted-foreground">{text}</p>
              </div>
              <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
            </Card>
          </Link>
        ))}
      </div>

      <section aria-labelledby="answers">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="answers" className="text-lg font-semibold">Your standard answers</h2>
          <Button variant="outline" size="sm" onClick={() => prefill.mutate()} loading={prefill.isPending}>Fill blanks from resume</Button>
        </div>
        <Card className="mb-4 bg-accent p-3 text-sm text-accent-foreground">
          Answers you give in your Inbox are saved here and reused, so you’re never asked the same thing twice.
        </Card>
        <ProfileForm />
        <Link href="/answers" className="mt-4 block">
          <Card className="flex items-center gap-3 p-4 transition-colors hover:bg-muted">
            <div className="min-w-0 flex-1">
              <p className="font-medium">Work permit, legal and personal answers</p>
              <p className="text-sm text-muted-foreground">Kept encrypted. You choose what autopilot may use.</p>
            </div>
            <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
          </Card>
        </Link>
      </section>
    </>
  );
}
