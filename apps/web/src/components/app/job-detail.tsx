'use client';
import { Briefcase, ExternalLink, MapPin, Wallet } from 'lucide-react';
import { descriptionBlocks, platformLabel, shortLocation } from '@/lib/application-view';
import { Badge } from '@/components/ui/card';
import { WhoCanApply, type WhoCanApplyFacts } from '@/components/app/who-can-apply';

interface JobFields extends WhoCanApplyFacts {
  url: string;
  location: string | null;
  platform: string;
  postedAt: string | null;
  description: string;
  requirements: string[];
  salary: string | null;
  jobType: string | null;
}

export const postedOn = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

/** The posting itself: facts, requirements and the description as scrollable plain text (never HTML). */
export function JobDetails({ job, headingLevel = 3 }: { job: JobFields; headingLevel?: 2 | 3 }) {
  const H = `h${headingLevel}` as 'h2' | 'h3';
  const blocks = descriptionBlocks(job.description);
  return (
    <div className="space-y-4">
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        {job.location && <li className="flex items-center gap-1"><MapPin className="size-4" aria-hidden />{shortLocation(job.location)}</li>}
        {job.salary && <li className="flex items-center gap-1"><Wallet className="size-4" aria-hidden /><span className="sr-only">Salary: </span>{job.salary}</li>}
        {job.jobType && <li className="flex items-center gap-1"><Briefcase className="size-4" aria-hidden /><span className="sr-only">Job type: </span>{job.jobType}</li>}
        {job.postedAt && <li>Posted <time dateTime={job.postedAt}>{postedOn(job.postedAt)}</time></li>}
        <li><Badge tone="neutral">{platformLabel(job.platform)}</Badge></li>
      </ul>
      <WhoCanApply job={job} heading={H} />
      {job.requirements.length > 0 && (
        <section>
          <H className="mb-2 text-sm font-semibold">Requirements</H>
          <ul className="list-disc space-y-1 pl-5 text-sm">{job.requirements.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </section>
      )}
      <section>
        <H className="mb-2 text-sm font-semibold">About the role</H>
        {blocks.length === 0 ? (
          <p className="text-sm text-muted-foreground">No description was saved for this job. Open the posting to read it.</p>
        ) : (
          <div tabIndex={0} role="region" aria-label="Job description" className="max-h-72 space-y-3 overflow-y-auto rounded-lg border border-border p-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2">
            {blocks.map((b, i) =>
              b.kind === 'ul' ? (
                <ul key={i} className="list-disc space-y-1 pl-5">{b.items.map((it, j) => <li key={j}>{it}</li>)}</ul>
              ) : (
                <p key={i} className="whitespace-pre-line">{b.text}</p>
              ),
            )}
          </div>
        )}
      </section>
      <a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline">
        View posting <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
      </a>
    </div>
  );
}
