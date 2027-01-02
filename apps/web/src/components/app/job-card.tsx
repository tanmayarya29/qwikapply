'use client';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, MapPin } from 'lucide-react';
import { api, type FeedItem } from '@/lib/api';
import { appliesAtSource, platformLabel, shortLocation } from '@/lib/application-view';
import { breaksRule, errorMessage, keys } from '@/lib/queries';
import { Button, buttonVariants } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Sheet } from '@/components/ui/sheet';
import { ConfirmDialog } from './confirm-dialog';
import { JobDetails, postedOn } from './job-detail';
import { KnownPeopleBadge, KnownPeoplePanel } from './known-people';
import { ScoreBadge } from './score-badge';
import { WhoCanApplyBadges } from './who-can-apply';

/** One matched job with what the user can do about it. */
export function JobCard({ item }: { item: FeedItem }) {
  const qc = useQueryClient();
  const [details, setDetails] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const done = () => {
    qc.invalidateQueries({ queryKey: keys.jobs });
    qc.invalidateQueries({ queryKey: keys.applications });
    qc.invalidateQueries({ queryKey: keys.inbox });
    qc.invalidateQueries({ queryKey: keys.stats });
  };
  const apply = useMutation({
    mutationFn: (anyway: boolean) => api.jobs.apply(item.id, anyway),
    onSuccess: () => {
      toast.success(`Applying to ${item.job.company.name}. We’ll tell you if we need anything.`);
      setWarning(null);
      setDetails(false);
      done();
    },
    onError: (e) => (breaksRule(e) ? setWarning(errorMessage(e)) : toast.error(errorMessage(e))),
  });
  const skip = useMutation({
    mutationFn: () => api.jobs.skip(item.id),
    onSuccess: () => {
      toast('Skipped. We won’t show this one again.');
      done();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const busy = apply.isPending || skip.isPending;
  const actions = (
    <>
      {appliesAtSource(item.job.platform) ? (
        <a href={item.job.url} target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
          Apply on {platformLabel(item.job.platform)} <ExternalLink className="size-4" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
        </a>
      ) : (
        <Button onClick={() => apply.mutate(false)} loading={apply.isPending} disabled={busy} aria-label={`Apply now to ${item.job.title} at ${item.job.company.name}`}>
          Apply now
        </Button>
      )}
      <Button variant="outline" onClick={() => skip.mutate(undefined, { onSuccess: () => setDetails(false) })} loading={skip.isPending} disabled={busy} aria-label={`Skip ${item.job.title}`}>
        Skip
      </Button>
    </>
  );

  return (
    <Card className="p-4 transition-colors hover:border-primary/40">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-snug">{item.job.title}</h2>
          <p className="text-sm text-muted-foreground">{item.job.company.name}</p>
        </div>
        <ScoreBadge score={item.matchScore} />
      </div>
      {item.job.location && (
        <p className="mt-2 flex items-center gap-1 text-sm text-muted-foreground">
          <MapPin className="size-4" aria-hidden /> {shortLocation(item.job.location)}
        </p>
      )}
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge tone="neutral">{platformLabel(item.job.platform)}</Badge>
        <KnownPeopleBadge company={item.job.company.name} />
        <WhoCanApplyBadges job={item.job} />
        {item.job.salary && <span>{item.job.salary}</span>}
        {item.job.jobType && <span>{item.job.jobType}</span>}
        {item.job.postedAt && <span>Posted <time dateTime={item.job.postedAt}>{postedOn(item.job.postedAt)}</time></span>}
      </p>
      {item.matchReason && <p className="mt-2 text-sm">{item.matchReason}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {actions}
        <Button variant="ghost" onClick={() => setDetails(true)} aria-haspopup="dialog" aria-label={`Details for ${item.job.title} at ${item.job.company.name}`}>
          Details
        </Button>
        <a
          href={item.job.url}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-sm text-primary underline"
        >
          View posting <ExternalLink className="size-3.5" aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>
      <Sheet open={details} onOpenChange={setDetails} title={item.job.title} description={item.job.company.name} size="lg" footer={actions} headerExtra={<ScoreBadge score={item.matchScore} />}>
        {item.matchReason && <p className="mb-4 text-sm">{item.matchReason}</p>}
        <JobDetails job={item.job} />
        <div className="mt-6"><KnownPeoplePanel applicationId={item.id} company={item.job.company.name} /></div>
      </Sheet>
      <ConfirmDialog
        open={!!warning}
        onOpenChange={(o) => !o && setWarning(null)}
        title="Apply anyway?"
        description={warning ?? ''}
        confirmLabel="Apply anyway"
        tone="primary"
        loading={apply.isPending}
        onConfirm={() => apply.mutate(true)}
      />
    </Card>
  );
}
