'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, Eye, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { api, type Application } from '@/lib/api';
import { canRemove, canResume, canRetry, maybeSent, platformLabel, submittedAnswers } from '@/lib/application-view';
import { errorMessage, keys } from '@/lib/queries';
import { useLiveSteps } from '@/lib/realtime';
import { applicationSkipReason, hasScreenshots, needsYou, plainFailureReason, plainTimeline, resumeSentLine, stageOfApp } from '@/lib/status';
import { cn } from '@/lib/utils';
import { Badge, ErrorState, Skeleton, StatusBadge } from '@/components/ui/card';
import { Button, buttonVariants } from '@/components/ui/button';
import { onTabListKeyDown } from '@/components/ui/tablist';
import { ScoreBadge } from '@/components/app/score-badge';
import { ApplicationScreenshots } from '@/components/app/application-screenshots';
import { FollowUpPanel, InterviewPrepPanel, StatusControl } from '@/components/app/application-extras';
import { RecruiterEmailPanel } from '@/components/app/recruiter-email';
import { KnownPeopleBadge, KnownPeoplePanel } from '@/components/app/known-people';
import { OutreachPanel } from '@/components/app/outreach-card';
import { SubmittedAnswers } from '@/components/app/application-answers';
import { JobDetails } from '@/components/app/job-detail';
import { ResumeViewer } from '@/components/app/resume-viewer';
import { useApplicationActions } from '@/components/app/application-actions';

const SENT = ['submitted', 'applied', 'screening', 'interviewing', 'offered', 'rejected', 'withdrawn'];

function ResumeSection({ app }: { app: Application }) {
  const qc = useQueryClient();
  const [viewing, setViewing] = useState(false);
  const sent = SENT.includes(app.status) || maybeSent(app);
  const canTailor = !sent && !['queued', 'applying'].includes(app.status);
  const tailor = useMutation({
    mutationFn: () => api.applications.tailor(app.id),
    onSuccess: (r) => {
      if (r.tailored) toast.success(r.note + (r.atsScore != null ? ` ATS score: ${r.atsScore}.` : ''));
      else toast(r.note);
      qc.invalidateQueries({ queryKey: keys.applications });
      qc.invalidateQueries({ queryKey: keys.resumes });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  // The runner logs "Resume attached: …" when it uploads the file, even if the run then stops before submitting.
  const raw = resumeSentLine(app);
  const line = raw && !sent ? raw.replace(/^Resume (?:sent|attached):\s*/i, 'Last attempt used: ') : raw;
  if (!app.resume && !line && !canTailor) return null;
  return (
    <section aria-labelledby="resume-heading" className="space-y-2">
      <h3 id="resume-heading" className="text-sm font-semibold">{sent ? 'Resume sent' : 'Resume to send'}</h3>
      {app.resume ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 truncate text-sm">{app.resume.name}</p>
          {app.resume.type === 'tailored' && <Badge tone="brand">Tailored</Badge>}
          {app.resume.atsScore != null && <Badge tone={app.resume.atsScore >= 80 ? 'success' : 'warning'}>ATS score {app.resume.atsScore}</Badge>}
          <Button variant="outline" size="sm" onClick={() => setViewing(true)} aria-label={`View resume ${app.resume.name}`}>
            <Eye className="size-4" aria-hidden />View
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{line ?? 'We will use your main resume.'}</p>
      )}
      {app.resume && line && <p className="text-xs text-muted-foreground">{line}</p>}
      {canTailor && (
        <div>
          <Button variant="subtle" size="sm" onClick={() => tailor.mutate()} loading={tailor.isPending}>
            <Sparkles className="size-4" aria-hidden />{tailor.isPending ? 'Tailoring…' : 'Tailor for this job'}
          </Button>
          {tailor.isPending && <p role="status" className="mt-1 text-xs text-muted-foreground">Rewriting your resume for this role. This can take up to 30 seconds.</p>}
        </div>
      )}
      {app.resume && <ResumeViewer resumeId={app.resume.id} name={app.resume.name} open={viewing} onOpenChange={setViewing} />}
    </section>
  );
}

/** Sites where the extension reads the user's list of applications and settles these by itself. */
const CHECKED_BY_EXTENSION = ['instahyre', 'naukri', 'foundit'];

/** Submit was pressed and the site never confirmed it. Only the user can find out, so ask rather than guess. */
function MaybeSent({ app }: { app: Application }) {
  const { id } = app;
  const site = CHECKED_BY_EXTENSION.includes(app.job.platform) ? platformLabel(app.job.platform) : null;
  const qc = useQueryClient();
  const mark = useMutation({
    mutationFn: () => api.applications.setStatus(id, 'submitted'),
    onSuccess: () => {
      toast.success('Marked as sent.');
      for (const queryKey of [keys.applications, keys.stats, keys.inbox, ['insights'] as const]) {
        void qc.invalidateQueries({ queryKey });
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div role="note" className="space-y-3 rounded-lg bg-info-bg p-3 text-sm">
      <p>
        {site
          ? `Apply was pressed on ${site}, but it showed no confirmation. The extension looks for it in your ${site} applications and updates this. If you can see it there yourself, mark it as sent.`
          : 'Submit was pressed, but the site didn’t confirm it. Look for a confirmation email, or check the company’s site before you apply again.'}
      </p>
      <Button variant="outline" size="sm" onClick={() => mark.mutate()} loading={mark.isPending}>It was sent</Button>
    </div>
  );
}

type DetailTab = 'timeline' | 'referral' | 'prep' | 'follow';

export function ApplicationDetail({ id, onClose, initialTab = 'timeline' }: { id: string; onClose: () => void; initialTab?: DetailTab }) {
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const q = useQuery({ queryKey: [...keys.applications, id], queryFn: () => api.applications.get(id) });
  const { run, archive } = useApplicationActions();
  const live = useLiveSteps()[id];
  if (q.isLoading) return <div className="space-y-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-24" /></div>;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const app = q.data!;
  const stage = stageOfApp(app);
  const needs = needsYou(app);
  const events = plainTimeline(app);
  const answers = submittedAnswers(app);
  const company = app.job.company.name;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge app={app} />
        <ScoreBadge score={app.matchScore} />
        <KnownPeopleBadge company={company} onClick={() => setTab('referral')} />
      </div>
      {app.status === 'applying' && (
        <p role="status" className="rounded-lg bg-accent p-3 text-sm">Applying now{live?.message ? `: ${live.message}` : '.'}</p>
      )}
      {stage === 'failed' && (
        <p role="note" className="rounded-lg bg-danger-bg p-3 text-sm text-danger">{plainFailureReason(app.lastError)}</p>
      )}
      {applicationSkipReason(app) && <p role="note" className="rounded-lg bg-accent p-3 text-sm">{applicationSkipReason(app)}</p>}
      {stage === 'failed' && app.submitAttemptedAt && (
        <p role="note" className="rounded-lg bg-warning-bg p-3 text-sm">We may already have sent this one. Check the company’s site before applying again.</p>
      )}
      {maybeSent(app) && <MaybeSent app={app} />}
      {needs && <p role="note" className="rounded-lg bg-warning-bg p-3 text-sm">{needs.text}.</p>}
      <div className="flex flex-wrap gap-2">
        {needs && (needs.href
          ? <Link href={needs.href} className={buttonVariants()}>{needs.action}</Link>
          : <a href={app.job.url} target="_blank" rel="noopener noreferrer" className={buttonVariants()}>{needs.action}<ExternalLink className="size-4" aria-hidden /><span className="sr-only">(opens in a new tab)</span></a>)}
        {canRetry(app) && (
          <Button onClick={() => run.mutate({ id, kind: 'retry', company })} loading={run.isPending}>
            <RotateCcw className="size-4" aria-hidden />Retry
          </Button>
        )}
        {canResume(app) && (
          <Button onClick={() => run.mutate({ id, kind: 'resume', company })} loading={run.isPending}>Resume</Button>
        )}
        {canRemove(app) && (
          <Button
            variant="ghost"
            onClick={() => {
              archive.mutate(
                { ids: [id], archived: true },
                {
                  onSuccess: (res) => {
                    if (res.results.some((r) => r.id === id && r.success)) onClose();
                  },
                },
              );
            }}
            loading={archive.isPending}
          >
            <Trash2 className="size-4" aria-hidden />Remove
          </Button>
        )}
      </div>
      {app.matchReason && <p className="text-sm">{app.matchReason}</p>}
      <ResumeSection app={app} />
      {answers.length > 0 || SENT.includes(app.status) ? (
        <section aria-labelledby="answers-heading" className="space-y-2">
          <h3 id="answers-heading" className="text-sm font-semibold">What we submitted</h3>
          <SubmittedAnswers rows={answers} />
        </section>
      ) : null}
      {hasScreenshots(app) && <ApplicationScreenshots id={id} />}
      <JobDetails job={app.job} />
      {(app.appliedAt || SENT.includes(app.status)) && !['queued', 'applying'].includes(app.status) && (
        <StatusControl id={id} current={app.status} />
      )}
      <div role="tablist" aria-label="Application details" onKeyDown={onTabListKeyDown} className="flex gap-1 border-b border-border">
        {([['timeline', 'Timeline'], ['referral', 'Referral'], ['prep', 'Interview prep'], ['follow', 'Follow-up']] as const).map(([t, label]) => (
          <button
            key={t}
            role="tab"
            id={`dtab-${t}`}
            type="button"
            aria-selected={tab === t}
            tabIndex={tab === t ? 0 : -1}
            aria-controls="dtab-panel"
            onClick={() => setTab(t)}
            className={cn('min-h-11 border-b-2 px-3 text-sm font-medium', tab === t ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </div>
      <div id="dtab-panel" role="tabpanel" aria-labelledby={`dtab-${tab}`}>
        {tab === 'referral' && (
          <div className="space-y-8">
            <KnownPeoplePanel applicationId={id} company={company} />
            <OutreachPanel applicationId={id} />
            <RecruiterEmailPanel applicationId={id} />
          </div>
        )}
        {tab === 'prep' && <InterviewPrepPanel id={id} />}
        {tab === 'follow' && <FollowUpPanel id={id} applied={!!app.appliedAt || stage === 'applied' || stage === 'interviewing' || stage === 'offer'} />}
        {tab === 'timeline' && (
          <div>
            <h3 className="mb-2 text-sm font-semibold">What happened</h3>
            {events.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing yet.</p>
            ) : (
              <ol className="space-y-3 border-l border-border pl-4">
                {events.map((e) => (
                  <li key={e.id} className="relative">
                    <span className="absolute -left-[1.3rem] top-1.5 size-2 rounded-full bg-primary" aria-hidden />
                    <p className="text-sm">{e.text}</p>
                    <p className="text-xs text-muted-foreground">
                      <time dateTime={e.at}>{new Date(e.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                      {!e.automated && ', by you'}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
