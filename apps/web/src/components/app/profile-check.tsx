'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, FileText, TriangleAlert, Upload } from 'lucide-react';
import { api, type ProfileCheckResult, type ProfileSite } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Textarea } from '@/components/ui/form';

/** What each site calls the parts of a profile. */
const SITE: Record<ProfileSite, { name: string; headline: string; about: string }> = {
  linkedin: { name: 'LinkedIn', headline: 'Headline', about: 'About' },
  instahyre: { name: 'Instahyre', headline: 'Headline', about: 'Summary' },
  naukri: { name: 'Naukri', headline: 'Resume headline', about: 'Profile summary' },
  foundit: { name: 'Foundit', headline: 'Headline', about: 'Summary' },
};

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied.`);
  } catch {
    toast.error('Your browser blocked copying. Select the text and copy it yourself.');
  }
}

/** A draft the user can change before copying. */
function Draft({ id, label, site, initial, limit, rows }: { id: string; label: string; site: string; initial: string; limit: number | null; rows: number }) {
  const [text, setText] = useState(initial);
  const over = limit != null && text.length > limit;
  return (
    <div className="space-y-2">
      <Field label={label} htmlFor={id} hint={limit == null ? `${text.length} characters` : `${text.length} of ${limit} characters`} error={over ? `${site} allows ${limit} characters.` : undefined}>
        <Textarea id={id} rows={rows} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <Button variant="outline" size="sm" disabled={!text.trim()} onClick={() => copy(text, label)}>Copy {label.toLowerCase()}</Button>
    </div>
  );
}

export function CheckResult({ id, name, result }: { id: string; name: string; result: ProfileCheckResult }) {
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="text-lg font-semibold">{result.score == null ? 'Your resume has too little to compare with' : `${result.score} out of 100`}</h3>
      {result.score != null && <p className="text-sm text-muted-foreground">Our own score, from your resume{result.jobsCompared > 0 && ` and ${result.jobsCompared} jobs you matched`}. {name} doesn’t use it.</p>}
      <ul className="mt-3 space-y-3 text-sm">
        {result.findings.map((f) => (
          <li key={f.title} className="flex gap-2">
            {f.ok ? <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />}
            <span className="min-w-0 break-words"><strong>{f.title}{f.ok ? '' : ', to fix'}.</strong> {f.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The user's profile on one site: a score, what to fix, and text to paste. Here they paste it or upload its PDF. */
export function ProfileCheck({ site }: { site: ProfileSite }) {
  const { name, headline, about } = SITE[site];
  const input = useRef<HTMLInputElement>(null);
  const [mine, setMine] = useState('');
  const first = useQuery({ queryKey: ['profile-check', site], queryFn: () => api.profile.check(site) });
  const check = useMutation({ mutationFn: (given: string | File) => api.profile.check(site, given), onError: (e) => toast.error(errorMessage(e)) });

  if (first.isLoading) return <Skeleton className="h-80" />;
  if (first.isError || !first.data) return <ErrorState message={errorMessage(first.error)} onRetry={() => first.refetch()} />;
  if (!first.data.hasResume) {
    return <EmptyState icon={FileText} title="Add your resume first" description="We check your profile against it." action={<Link href="/profile" className="text-primary underline">Go to Profile</Link>} />;
  }
  const result = check.data;
  const s = result ?? first.data;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <div className="space-y-6">
        <Card className="p-4">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); check.mutate(mine); }}>
            <p className="text-sm">
              {site === 'linkedin'
                ? 'On your LinkedIn profile, save it as a PDF from the menu under your name, and upload it. Or copy the whole page and paste it.'
                : `Open your profile on ${name}, select the whole page, copy it and paste it here.`}
            </p>
            <Field label={`Your ${name} profile`} htmlFor={`${site}-mine`} hint="We compare it with your resume and don’t keep it.">
              <Textarea id={`${site}-mine`} rows={6} maxLength={60000} value={mine} onChange={(e) => setMine(e.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={check.isPending} disabled={!mine.trim()}>Check my profile</Button>
              <input
                ref={input}
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                tabIndex={-1}
                aria-label={`${name} profile as a PDF`}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) check.mutate(f); }}
              />
              <Button type="button" variant="outline" disabled={check.isPending} onClick={() => input.current?.click()}><Upload className="size-4" aria-hidden />Upload a PDF</Button>
            </div>
          </form>
        </Card>
        <div aria-live="polite">{result && <CheckResult id={`${site}-result`} name={name} result={result} />}</div>
      </div>

      <Card className="space-y-6 p-4">
        <h3 className="text-lg font-semibold">Text to paste</h3>
        <Draft id={`${site}-headline`} label={headline} site={name} initial={first.data.headline} limit={first.data.headlineLimit} rows={2} />
        <Draft id={`${site}-about`} label={about} site={name} initial={first.data.about} limit={first.data.aboutLimit} rows={10} />
        <section aria-labelledby={`${site}-skills`}>
          <h4 id={`${site}-skills`} className="text-sm font-medium">{result ? 'Skills missing from your profile' : s.skills.some((k) => k.jobs > 0) ? 'Skills to list, most asked-for first' : 'Skills to list'}</h4>
          {s.skills.length ? (
            <>
              <ul className="mt-2 divide-y divide-border text-sm">
                {s.skills.map((k) => (
                  <li key={k.skill} className="flex justify-between gap-4 py-1.5">
                    <span className="min-w-0 break-words">{k.skill}</span>
                    {k.jobs > 0 && <span className="shrink-0 text-muted-foreground">{k.jobs} of {s.jobsCompared} jobs</span>}
                  </li>
                ))}
              </ul>
              <Button className="mt-2" variant="outline" size="sm" onClick={() => copy(s.skills.map((k) => k.skill).join(', '), 'Skills')}>Copy skills</Button>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">{result ? 'None. Every skill on your resume is there.' : 'Your resume lists no skills we could read.'}</p>
          )}
        </section>
      </Card>
    </div>
  );
}
