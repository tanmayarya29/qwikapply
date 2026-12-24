'use client';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Eye, GitCompare } from 'lucide-react';
import { api, type Resume, type StructuredResume } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { diffBullets, pairExperience } from '@/lib/resume-diff';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge, Card, Skeleton } from '@/components/ui/card';
import { InfoTip } from './info-tip';
import { RenameResume, ViewResumeSheet } from './resume-list';

/** Opens the resume's PDF through a short-lived link. */
export function useDownloadResume() {
  return useMutation({
    mutationFn: (id: string) => api.resumes.file(id),
    onSuccess: (f) => {
      window.open(f.url, '_blank', 'noopener,noreferrer');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

function Bullet({ text, tone }: { text: string; tone: 'kept' | 'added' | 'removed' }) {
  const cls = tone === 'added' ? 'bg-success-bg' : tone === 'removed' ? 'bg-danger-bg line-through opacity-80' : '';
  return (
    <li className={`rounded px-1.5 py-0.5 text-sm ${cls}`}>
      {tone === 'added' && <span className="sr-only">Added: </span>}
      {tone === 'removed' && <span className="sr-only">Not in this version: </span>}
      {text}
    </li>
  );
}

function Compare({ original, tailored }: { original: StructuredResume; tailored: StructuredResume }) {
  const pairs = pairExperience(original.experience, tailored.experience);
  const summaryChanged = original.summary.trim() !== tailored.summary.trim();
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">Green is new wording in the tailored version. Struck-through lines were left out or reworded.</p>
      {summaryChanged && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div><h4 className="mb-1 text-sm font-semibold">Original summary</h4><p className="text-sm">{original.summary || 'None'}</p></div>
          <div><h4 className="mb-1 text-sm font-semibold">Tailored summary</h4><p className="text-sm">{tailored.summary || 'None'}</p></div>
        </div>
      )}
      {pairs.map(({ tailored: t, original: o }, i) => {
        const d = diffBullets(o?.bullets ?? [], t.bullets);
        return (
          <div key={i} className="space-y-2">
            <h4 className="text-sm font-semibold">{[t.title, t.company].filter(Boolean).join(' at ') || `Job ${i + 1}`}</h4>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">Original</p>
                <ul className="space-y-1">
                  {(o?.bullets ?? []).map((b, j) => <Bullet key={j} text={b} tone={d.removed.includes(b) ? 'removed' : 'kept'} />)}
                  {!o && <li className="text-sm text-muted-foreground">Not in your original resume.</li>}
                  {o && o.bullets.length === 0 && <li className="text-sm text-muted-foreground">No bullet points.</li>}
                </ul>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">Tailored</p>
                <ul className="space-y-1">
                  {t.bullets.map((b, j) => <Bullet key={j} text={b} tone={d.added.includes(b) ? 'added' : 'kept'} />)}
                  {t.bullets.length === 0 && <li className="text-sm text-muted-foreground">No bullet points.</li>}
                </ul>
              </div>
            </div>
          </div>
        );
      })}
      {pairs.length === 0 && <p className="text-sm text-muted-foreground">No work history to compare.</p>}
    </div>
  );
}

function CompareLoader({ tailoredId, originalId }: { tailoredId: string; originalId: string }) {
  const t = useQuery({ queryKey: [...keys.resumes, tailoredId, 'structured'], queryFn: () => api.resumes.structured(tailoredId) });
  const o = useQuery({ queryKey: [...keys.resumes, originalId, 'structured'], queryFn: () => api.resumes.structured(originalId) });
  if (t.isLoading || o.isLoading) return <Skeleton className="h-24" />;
  if (t.isError || o.isError) return <p role="alert" className="text-sm text-danger">{errorMessage(t.error ?? o.error)}</p>;
  return <Compare original={o.data!.structured} tailored={t.data!.structured} />;
}

/** The tailored version we made for each job, with the PDF that was (or will be) sent. */
export function TailoredResumes({ resumes }: { resumes: Resume[] }) {
  const download = useDownloadResume();
  const [open, setOpen] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Resume | null>(null);
  const tailored = resumes.filter((r) => r.type === 'tailored');
  const original = resumes.find((r) => r.type === 'master');
  if (tailored.length === 0) return null;

  return (
    <section aria-labelledby="tailored" className="mb-10">
      <h2 id="tailored" className="mb-1 text-lg font-semibold">Tailored for each job</h2>
      <p className="mb-3 text-sm text-muted-foreground">We reword and reorder your resume to fit a job, and never add anything you haven’t done.</p>
      <ul className="space-y-2">
        {tailored.map((r) => {
          const job = r.targetJob;
          const title = job ? `${job.title}${job.company?.name ? ` at ${job.company.name}` : ''}` : r.name;
          const ready = !!r.renderedFileKey;
          return (
            <li key={r.id}>
              <Card className="p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{title}</p>
                    <p className="text-xs text-muted-foreground">Made {timeAgo(r.createdAt)}{ready ? '' : ' · PDF is being prepared'}</p>
                    <RenameResume resume={r} />
                  </div>
                  {r.atsScore != null && (
                    <span className="inline-flex items-center">
                      <Badge tone={r.atsScore >= 80 ? 'success' : r.atsScore >= 60 ? 'warning' : 'danger'}>ATS score {r.atsScore}</Badge>
                      <InfoTip label="What is the ATS score?">
                        Many employers use software (an ATS) to scan resumes. This score estimates how well this version’s wording matches the job, out of 100. It’s a guide, not a guarantee.
                      </InfoTip>
                    </span>
                  )}
                  <Button variant="outline" size="sm" onClick={() => setViewing(r)}>
                    <Eye className="size-4" aria-hidden />View<span className="sr-only"> {title}</span>
                  </Button>
                  <Button variant="outline" size="sm" disabled={!ready} loading={download.isPending && download.variables === r.id} onClick={() => download.mutate(r.id)}>
                    <Download className="size-4" aria-hidden />Download PDF
                  </Button>
                  {original && (
                    <Button variant="ghost" size="sm" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                      <GitCompare className="size-4" aria-hidden />Compare to original
                    </Button>
                  )}
                </div>
                {open === r.id && original && (
                  <div className="mt-3 border-t border-border pt-3">
                    <CompareLoader tailoredId={r.id} originalId={original.id} />
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      {viewing && <ViewResumeSheet resume={viewing} open onOpenChange={(o) => !o && setViewing(null)} />}
    </section>
  );
}
