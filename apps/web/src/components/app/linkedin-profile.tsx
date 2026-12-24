'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileText } from 'lucide-react';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';

const LIMITS = { headline: 220, about: 2600 };
const AREA = { headline: 'Headline', about: 'About', skills: 'Skills', experience: 'Experience' } as const;

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied.`);
  } catch {
    toast.error('Your browser blocked copying. Select the text and copy it yourself.');
  }
}

/** A draft the user can change before copying. */
function Draft({ id, label, initial, max, rows }: { id: string; label: string; initial: string; max: number; rows: number }) {
  const [text, setText] = useState(initial);
  const over = text.length > max;
  return (
    <div className="space-y-2">
      <Field label={label} htmlFor={id} hint={`${text.length} of ${max} characters`} error={over ? `LinkedIn allows ${max} characters.` : undefined}>
        <Textarea id={id} rows={rows} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <Button variant="outline" size="sm" disabled={!text.trim()} onClick={() => copy(text, label)}>Copy {label === 'About' ? 'About text' : 'headline'}</Button>
    </div>
  );
}

export function LinkedInProfile() {
  const first = useQuery({ queryKey: ['linkedin-suggestions'], queryFn: () => api.profile.linkedIn({}) });
  const [mine, setMine] = useState({ headline: '', about: '', skills: '' });
  const compare = useMutation({ mutationFn: () => api.profile.linkedIn(mine), onError: (e) => toast.error(errorMessage(e)) });

  if (first.isLoading) return <Skeleton className="h-80" />;
  if (first.isError || !first.data) return <ErrorState message={errorMessage(first.error)} onRetry={() => first.refetch()} />;
  if (!first.data.hasResume) {
    return <EmptyState icon={FileText} title="Add your resume first" description="The suggestions come from what it says." action={<Link href="/profile" className="text-primary underline">Go to Profile</Link>} />;
  }
  const s = compare.data ?? first.data;
  const compared = !!compare.data;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Card className="space-y-6 p-4">
        <h2 className="text-lg font-semibold">Text to use</h2>
        <Draft id="li-headline" label="Headline" initial={first.data.headline} max={LIMITS.headline} rows={2} />
        <Draft id="li-about" label="About" initial={first.data.about} max={LIMITS.about} rows={10} />
        <section aria-labelledby="li-skills">
          <h3 id="li-skills" className="text-sm font-medium">{compared ? 'Skills missing from what you pasted' : s.skills.some((k) => k.jobs > 0) ? 'Skills to list, most asked-for first' : 'Skills to list'}</h3>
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
              <Button className="mt-2" variant="outline" size="sm" onClick={() => copy(s.skills.map((k) => k.skill).join('\n'), 'Skills')}>Copy skills</Button>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">{compared ? 'None. Every skill on your resume is there.' : 'Your resume lists no skills we could read.'}</p>
          )}
        </section>
      </Card>

      <div className="space-y-6">
        <Card className="p-4">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); compare.mutate(); }}>
            <div>
              <h2 className="text-lg font-semibold">Check your current profile</h2>
              <p className="text-sm text-muted-foreground">Paste what you have now. We compare it and don’t keep it. We never open LinkedIn for this.</p>
            </div>
            <Field label="Your headline" htmlFor="li-my-headline">
              <Input id="li-my-headline" maxLength={1000} value={mine.headline} onChange={(e) => setMine({ ...mine, headline: e.target.value })} />
            </Field>
            <Field label="Your About text" htmlFor="li-my-about">
              <Textarea id="li-my-about" rows={5} maxLength={10000} value={mine.about} onChange={(e) => setMine({ ...mine, about: e.target.value })} />
            </Field>
            <Field label="Your skills" htmlFor="li-my-skills">
              <Textarea id="li-my-skills" rows={3} maxLength={10000} value={mine.skills} onChange={(e) => setMine({ ...mine, skills: e.target.value })} />
            </Field>
            <Button type="submit" loading={compare.isPending} disabled={!Object.values(mine).some((v) => v.trim())}>Compare</Button>
          </form>
        </Card>
        <section aria-labelledby="li-tips" aria-live="polite">
          <h2 id="li-tips" className="mb-2 text-lg font-semibold">What to improve</h2>
          {s.tips.length ? (
            <ul className="space-y-3 text-sm">
              {s.tips.map((t) => <li key={t.text}><strong>{AREA[t.area]}.</strong> {t.text}</li>)}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{compared ? 'Nothing stands out.' : 'Paste your current text to get suggestions on it.'}</p>
          )}
        </section>
      </div>
    </div>
  );
}
