import { ExternalLink } from 'lucide-react';
import { jobSearches, type JobSearch } from '@/lib/job-searches';

function Links({ title, items }: { title: string; items: JobSearch[] }) {
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="mt-1.5 space-y-1.5">
        {items.map((s) => (
          <li key={s.url}>
            <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline">
              {s.label} <ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Searches the user opens themselves, on sites we don't read. */
export function JobSearchLinks({ roles, places, linkedInOnly = false }: { roles: string[]; places: string[]; linkedInOnly?: boolean }) {
  const s = jobSearches(roles, places);
  if (!s.jobs.length) return null;
  return (
    <section aria-labelledby="look-elsewhere" className={linkedInOnly ? undefined : 'mt-10 border-t border-border pt-6'}>
      <h2 id="look-elsewhere" className="text-lg font-semibold">{linkedInOnly ? 'Search the last 24 hours' : 'Look elsewhere'}</h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        {linkedInOnly
          ? 'Ready-made searches for your roles. We don’t read LinkedIn, so open them yourself.'
          : 'Your roles, posted in the last 24 hours. We don’t read these sites, so open them yourself.'}
      </p>
      <div className="mt-4 grid gap-6 sm:grid-cols-3">
        <Links title="LinkedIn jobs" items={s.jobs} />
        <Links title="LinkedIn hiring posts" items={s.posts} />
        {!linkedInOnly && <Links title="Company job pages" items={s.companySites} />}
      </div>
    </section>
  );
}
