'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileText, Lock } from 'lucide-react';
import { api, type GovDocument } from '@/lib/api';
import { dayText, DOCUMENT_LABELS, kb, PERSONAL_DOCUMENTS } from '@/lib/gov-jobs';
import { errorMessage, keys } from '@/lib/queries';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Select } from '@/components/ui/form';
import { ConfirmDialog } from './confirm-dialog';
import { GovPhoto } from './gov-photo';

const UPLOADS = Object.entries(DOCUMENT_LABELS).filter(([k]) => !['photo', 'signature', 'thumb', 'declaration'].includes(k));

function AddDocument() {
  const qc = useQueryClient();
  const personal = useQuery({ queryKey: keys.govPersonal, queryFn: api.gov.personal });
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState('class10');
  const [file, setFile] = useState<File | null>(null);
  const locked = PERSONAL_DOCUMENTS.includes(kind) && !personal.data?.allowed;
  const upload = useMutation({
    mutationFn: () => api.gov.upload(file!, kind as GovDocument['kind'], DOCUMENT_LABELS[kind]),
    onSuccess: () => {
      toast.success('Saved.');
      setFile(null);
      if (input.current) input.current.value = '';
      qc.invalidateQueries({ queryKey: keys.govDocuments });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="p-4">
      <h2 className="text-base font-semibold">Add a certificate</h2>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (file && !locked) upload.mutate(); }}>
        <Field label="Document" htmlFor="gov-kind">
          <Select id="gov-kind" value={kind} onChange={(e) => setKind(e.target.value)}>{UPLOADS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
        </Field>
        <Field label="PDF or JPG, up to 5 MB" htmlFor="gov-file" className="min-w-0 flex-1 basis-56">
          <input ref={input} id="gov-file" type="file" accept="application/pdf,image/jpeg" className="block w-full text-sm file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-lg file:border file:border-solid file:border-input file:bg-card file:px-4 file:text-sm file:font-medium file:text-foreground" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Button type="submit" loading={upload.isPending} disabled={!file || locked}>Save</Button>
      </form>
      {locked && <p className="mt-3 text-sm text-warning">This shows your category or disability. Turn on saving those first, under <Link href="/gov-jobs?tab=details" className="underline underline-offset-2">My details</Link>.</p>}
      {kind === 'id_card' && <p className="mt-3 text-sm">For Aadhaar, use the masked version, which hides the first eight digits. We never attach an ID by ourselves.</p>}
      <p className="mt-3 text-xs text-muted-foreground">UPSC takes certificates as PDFs of 50 to 300 KB. We keep your file as it is and don’t change its size.</p>
    </Card>
  );
}

export function GovDocuments() {
  const qc = useQueryClient();
  const docs = useQuery({ queryKey: keys.govDocuments, queryFn: api.gov.documents });
  const [removing, setRemoving] = useState<GovDocument | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.gov.removeDocument(id),
    onSuccess: () => {
      toast.success('Deleted for good.');
      setRemoving(null);
      qc.invalidateQueries({ queryKey: keys.govDocuments });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-5">
      <GovPhoto />
      <AddDocument />
      <section aria-labelledby="gov-saved">
        <h2 id="gov-saved" className="mb-2 text-base font-semibold">Saved documents</h2>
        {docs.isPending && <Skeleton className="h-24" />}
        {docs.isError && <ErrorState message={errorMessage(docs.error)} onRetry={() => docs.refetch()} />}
        {docs.data?.length === 0 && <EmptyState icon={FileText} title="No documents yet" description="Prepare a photo or add a certificate above." />}
        {!!docs.data?.length && (
          <Card>
            <ul className="divide-y divide-border">
              {docs.data.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">{d.name}</p>
                    <p className="text-muted-foreground">{d.mimeType === 'image/jpeg' ? 'JPG' : 'PDF'}, {kb(d.size)}{d.width ? `, ${d.width} × ${d.height}` : ''}, added {dayText(d.createdAt)}</p>
                  </div>
                  <div className="flex gap-2">
                    <a className={buttonVariants({ variant: 'outline', size: 'sm' })} href={api.gov.fileUrl(d.id)} download aria-label={`Download ${d.name}`}>Download</a>
                    <Button variant="ghost" size="sm" onClick={() => setRemoving(d)} aria-label={`Delete ${d.name}`}>Delete</Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
        Each file is encrypted with its own key before it is stored. Only you can open it here. It is never sent to an AI service, and deleting it or your account removes it.
      </p>
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Delete ${removing?.name ?? 'this document'}?`} description="This can’t be undone." loading={remove.isPending} onConfirm={() => removing && remove.mutate(removing.id)} />
    </div>
  );
}
