'use client';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Eye, FileText, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useReadAgain } from './resume-reading';
import { api, parseResume, type Resume } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { Sheet } from '@/components/ui/sheet';
import { ConfirmDialog } from './confirm-dialog';
import { ResumeEditor } from './resume-editor';
import { ResumePreview } from './resume-preview';
import { useDownloadResume } from './tailored-resumes';

/** Change a resume's name. Shows the name with an Edit-name button, and a small form while editing. */
export function RenameResume({ resume }: { resume: Resume }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(resume.name);
  const save = useMutation({
    mutationFn: (n: string) => api.resumes.rename(resume.id, n),
    onSuccess: () => {
      toast.success('Renamed.');
      setEditing(false);
      qc.invalidateQueries({ queryKey: keys.resumes });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!editing) {
    return (
      <div className="flex min-w-0 items-center gap-1">
        <p className="truncate text-sm font-medium">{resume.name}</p>
        <Button variant="ghost" size="icon" className="size-8" aria-label={`Rename ${resume.name}`} onClick={() => { setName(resume.name); setEditing(true); }}>
          <Pencil className="size-3.5" />
        </Button>
      </div>
    );
  }
  const trimmed = name.trim();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => { e.preventDefault(); if (trimmed && trimmed !== resume.name) save.mutate(trimmed); else setEditing(false); }}
    >
      <Field label="Resume name" htmlFor={`rename-${resume.id}`} className="min-w-48 flex-1">
        <Input id={`rename-${resume.id}`} value={name} maxLength={200} autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
      <Button type="submit" size="sm" loading={save.isPending} disabled={!trimmed}>Save</Button>
      <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
    </form>
  );
}

/** Opens a resume's PDF in a drawer. */
export function ViewResumeSheet({ resume, open, onOpenChange }: { resume: Resume; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={resume.name} description="Preview of the PDF">
      {open && <ResumePreview id={resume.id} name={resume.name} className="h-[65vh]" />}
    </Sheet>
  );
}

/** The resumes you uploaded: rename, view, download, edit next to a live preview, and remove (with a check first). */
export function ResumeList({ resumes }: { resumes: Resume[] }) {
  const qc = useQueryClient();
  const download = useDownloadResume();
  const [editing, setEditing] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Resume | null>(null);
  const [removing, setRemoving] = useState<Resume | null>(null);
  const [previewKey, setPreviewKey] = useState(0);
  const remove = useMutation({
    mutationFn: (id: string) => api.resumes.remove(id),
    onSuccess: () => {
      toast('Resume removed.');
      setRemoving(null);
      qc.invalidateQueries({ queryKey: keys.resumes });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const again = useReadAgain();

  return (
    <>
      <ul className="space-y-2">
        {resumes.map((r) => {
          const parsed = parseResume(r);
          const isEditing = editing === r.id;
          return (
            <li key={r.id}>
              <Card className="p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <FileText className="size-5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <RenameResume resume={r} />
                    <p className="truncate text-xs text-muted-foreground">
                      {parsed.personalInfo.name ? `${parsed.personalInfo.name} · ` : ''}Added {timeAgo(r.createdAt)}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setViewing(r)}>
                    <Eye className="size-4" aria-hidden />View<span className="sr-only"> {r.name}</span>
                  </Button>
                  {r.fileUrl && (
                    <Button variant="ghost" size="icon" aria-label={`Download ${r.name}`} onClick={() => download.mutate(r.id)} disabled={download.isPending}>
                      <Download className="size-4" />
                    </Button>
                  )}
                  <Button variant="outline" size="sm" aria-expanded={isEditing} onClick={() => setEditing(isEditing ? null : r.id)}>
                    <Pencil className="size-4" aria-hidden />{isEditing ? 'Close editor' : 'Edit'}
                  </Button>
                  {r.type === 'master' && (
                    <Button variant="ghost" size="icon" aria-label={`Read ${r.name} again`} title="Read again" onClick={() => again.mutate(r.id)} disabled={again.isPending}>
                      <RefreshCw className={`size-4 ${again.isPending && again.variables === r.id ? 'animate-spin motion-reduce:animate-none' : ''}`} />
                    </Button>
                  )}
                  <Button variant="ghost" size="icon" aria-label={`Remove ${r.name}`} onClick={() => setRemoving(r)}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                {isEditing && (
                  <div className="mt-4 border-t border-border pt-4">
                    <p className="mb-4 text-sm text-muted-foreground">
                      Fix anything we read wrong. We use this text to tailor your resume and answer questions. Your uploaded file is still what gets sent, unless we made a tailored version for the job.
                    </p>
                    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                      <ResumeEditor id={r.id} onSaved={() => setTimeout(() => setPreviewKey((k) => k + 1), 2500)} />
                      <section aria-label="Preview" className="lg:sticky lg:top-4 lg:self-start">
                        <h3 className="mb-2 text-base font-semibold">Preview</h3>
                        <ResumePreview id={r.id} name={r.name} refreshKey={previewKey} />
                      </section>
                    </div>
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      {viewing && <ViewResumeSheet resume={viewing} open onOpenChange={(o) => !o && setViewing(null)} />}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.name ?? 'this resume'}?`}
        description="Tailored versions made from it stay. Jobs we already applied to are not affected. This can’t be undone."
        confirmLabel="Remove resume"
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </>
  );
}
