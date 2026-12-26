import { ExternalLink } from 'lucide-react';
import type { FeedItem } from '@/lib/api';
import { shortLocation } from '@/lib/application-view';
import { Badge } from '@/components/ui/card';

export type WhoCanApplyFacts = Partial<Pick<FeedItem['job'], 'visa' | 'remote' | 'homeCountry'>>;

const VISA = {
  offered: { tone: 'success', label: 'Post offers a visa' },
  likely: { tone: 'info', label: 'Employer may sponsor a visa' },
  relocation: { tone: 'neutral', label: 'Post offers help with moving' },
  unlikely: { tone: 'warning', label: 'Visa sponsorship unlikely' },
  unknown: { tone: 'warning', label: 'Visa sponsorship not stated' },
  no_country: { tone: 'warning', label: 'Country not stated' },
} as const;

function remoteLabel(r: NonNullable<WhoCanApplyFacts['remote']>): string {
  if (r.openToYou) return 'Remote, open to your country';
  if (!r.places.length) return 'Remote, countries not stated';
  return `Remote, only from ${shortLocation(r.places.join(', '), 40)}`;
}

export function WhoCanApplyBadges({ job }: { job: WhoCanApplyFacts }) {
  return (
    <>
      {job.homeCountry && !job.remote && <Badge tone="success">In {job.homeCountry}</Badge>}
      {job.visa && <Badge tone={VISA[job.visa.status].tone}>{VISA[job.visa.status].label}</Badge>}
      {job.remote && <Badge tone={job.remote.openToYou ? 'success' : job.remote.openToYou === false ? 'warning' : 'neutral'}>{remoteLabel(job.remote)}</Badge>}
    </>
  );
}

/** The same for a job from an alert email, where we only have its place and the employer's name. */
export function LeadVisaBadge({ visa }: { visa?: string | null }) {
  if (visa === 'may_sponsor') return <Badge tone="info">Employer may sponsor a visa</Badge>;
  if (visa === 'unknown') return <Badge tone="warning">Abroad, no visa sponsor known</Badge>;
  return visa === null ? <Badge tone="warning">Country not stated</Badge> : null;
}

/** What the post says, in its own words, kept apart from what only an official list suggests. */
export function WhoCanApply({ job, heading: H }: { job: WhoCanApplyFacts; heading: 'h2' | 'h3' }) {
  const { visa, remote } = job;
  if (!visa && !remote) return null;
  return (
    <section>
      <H className="mb-2 text-sm font-semibold">Who can apply</H>
      <div className="space-y-2 text-sm">
        <p className="flex flex-wrap gap-2"><WhoCanApplyBadges job={job} /></p>
        {visa?.status === 'unknown' && <p>The job is abroad. The post doesn’t mention a visa, and the employer isn’t on an official sponsor list we read. Ask them before you apply.</p>}
        {visa?.status === 'no_country' && <p>The post doesn’t say which country the job is in, so you may need a visa for it.</p>}
        {visa?.quote && <p>The post says: <q>{visa.quote}</q></p>}
        {visa?.source && visa.sourceUrl && (
          <p>
            {visa.employer} is on{' '}
            <a href={visa.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline">
              {visa.source} <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
            </a>
            .{visa.status === 'likely' && ' That doesn’t mean this job comes with a visa, and another firm can have the same name. Ask the employer.'}
          </p>
        )}
      </div>
    </section>
  );
}
