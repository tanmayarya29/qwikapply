'use client';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { MessageSquareText, Search, Trash2 } from 'lucide-react';
import { api, type QAEntry } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { ConfirmDialog } from './confirm-dialog';

export type SourceFilter = 'all' | 'user' | 'ai' | 'resume' | 'review' | 'short';

export function sourceKind(source: string): Exclude<SourceFilter, 'all' | 'short'> | 'other' {
  if (source === 'user') return 'user';
  if (source === 'ai' || source === 'ai_generated') return 'ai';
  if (source === 'resume') return 'resume';
  if (source === 'pending_review') return 'review';
  return 'other';
}

const SOURCE_LABEL = { user: 'You', ai: 'AI', resume: 'From resume', review: 'Needs review', other: 'Other' } as const;
const SOURCE_TONE = { user: 'success', ai: 'brand', resume: 'neutral', review: 'warning', other: 'neutral' } as const;

/** Search is case-insensitive over the question and answer. */
export function filterAnswers(entries: QAEntry[], f: { search: string; category: string; source: SourceFilter }): QAEntry[] {
  const q = f.search.trim().toLowerCase();
  return entries.filter((e) => {
    if (f.category !== 'all' && e.category !== f.category) return false;
    if (f.source === 'short' ? !e.tooShort : f.source !== 'all' && sourceKind(e.source) !== f.source) return false;
    if (q && !`${e.question}\n${e.answer}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

const categoryLabel = (c: string) => c.replace(/[_-]+/g, ' ').replace(/^\w/, (m) => m.toUpperCase());

export function SavedAnswers() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.qa, queryFn: api.qa.list });
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [source, setSource] = useState<SourceFilter>('all');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<QAEntry | null>(null);

  const entries = useMemo(() => q.data ?? [], [q.data]);
  const categories = useMemo(() => [...new Set(entries.map((e) => e.category))].sort(), [entries]);
  const shown = useMemo(() => filterAnswers(entries, { search, category, source }), [entries, search, category, source]);
  const dirty = entries.filter((e) => drafts[e.id] !== undefined && drafts[e.id] !== e.answer);
  const needsReview = entries.filter((e) => sourceKind(e.source) === 'review').length;
  const tooShort = entries.filter((e) => e.tooShort).length;
  const toConfirm = source === 'review' ? shown.filter((e) => (drafts[e.id] ?? e.answer).trim()) : [];

  const patch = (u: QAEntry) => qc.setQueryData<QAEntry[]>(keys.qa, (old) => old?.map((e) => (e.id === u.id ? { ...e, ...u } : e)));
  const clearDraft = (id: string) => setDrafts((d) => { const n = { ...d }; delete n[id]; return n; });

  const save = useMutation({
    mutationFn: (e: QAEntry) => api.qa.update(e.id, { answer: drafts[e.id] ?? e.answer }),
    onSuccess: (u) => { patch(u); clearDraft(u.id); toast.success('Saved.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveAll = useMutation({
    mutationFn: async (list: QAEntry[]) => {
      const results = await Promise.allSettled(list.map((e) => api.qa.update(e.id, { answer: drafts[e.id] ?? e.answer })));
      results.forEach((r, i) => { if (r.status === 'fulfilled') { patch(r.value); clearDraft(list[i].id); } });
      return results.filter((r) => r.status === 'rejected').length;
    },
    onSuccess: (failed, list) => (failed ? toast.error(`${failed} of ${list.length} didn’t save. Try those again.`) : toast.success(`Saved ${list.length} answer${list.length === 1 ? '' : 's'}.`)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.qa.remove(id),
    onSuccess: (_r, id) => {
      qc.setQueryData<QAEntry[]>(keys.qa, (old) => old?.filter((e) => e.id !== id));
      clearDraft(id);
      setRemoving(null);
      toast('Answer deleted.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading) return <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  if (entries.length === 0) {
    return (
      <EmptyState
        icon={MessageSquareText}
        title="No saved answers yet"
        description="When an application asks something new, you answer it once in your Inbox and it’s saved here to reuse."
      />
    );
  }

  return (
    <div className="space-y-4">
      <Card className="grid gap-3 p-3 sm:grid-cols-[1fr_auto_auto]">
        <Field label="Search" htmlFor="qa-search">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="qa-search" type="search" className="pl-9" placeholder="Search questions and answers" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </Field>
        <Field label="Topic" htmlFor="qa-category">
          <Select id="qa-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">All topics</option>
            {categories.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
          </Select>
        </Field>
        <Field label="Who wrote it" htmlFor="qa-source">
          <Select id="qa-source" value={source} onChange={(e) => setSource(e.target.value as SourceFilter)}>
            <option value="all">Anyone</option>
            <option value="user">You</option>
            <option value="ai">AI</option>
            <option value="resume">From your resume</option>
            <option value="review">Needs review{needsReview ? ` (${needsReview})` : ''}</option>
            <option value="short">Too short{tooShort ? ` (${tooShort})` : ''}</option>
          </Select>
        </Field>
      </Card>

      {needsReview > 0 && source !== 'review' && (
        <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warning-bg p-3 text-sm">
          <p>{needsReview === 1 ? '1 answer is' : `${needsReview} answers are`} waiting for you to check. No form uses them until you do.</p>
          <Button variant="outline" size="sm" onClick={() => setSource('review')}>Check them</Button>
        </div>
      )}

      {tooShort > 0 && source !== 'short' && (
        <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warning-bg p-3 text-sm">
          <p>{tooShort === 1 ? '1 answer is' : `${tooShort} answers are`} too short for the question. No form uses them until you add a sentence or two.</p>
          <Button variant="outline" size="sm" onClick={() => setSource('short')}>Show them</Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-sm text-muted-foreground">
          Showing {shown.length} of {entries.length} answer{entries.length === 1 ? '' : 's'}
        </p>
        {source === 'review' ? (
          <Button disabled={toConfirm.length === 0} loading={saveAll.isPending} onClick={() => saveAll.mutate(toConfirm)}>
            Use {toConfirm.length === 1 ? 'this answer' : `these ${toConfirm.length} answers`}
          </Button>
        ) : (
          <Button disabled={dirty.length === 0} loading={saveAll.isPending} onClick={() => saveAll.mutate(dirty)}>
            Save all changes{dirty.length ? ` (${dirty.length})` : ''}
          </Button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Nothing matches. Try a different search or filter.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((e) => {
            const kind = sourceKind(e.source);
            const value = drafts[e.id] ?? e.answer;
            const changed = value !== e.answer;
            return (
              <li key={e.id}>
                <Card className={`space-y-3 p-4 ${kind === 'review' ? 'border-warning' : ''}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="min-w-0 flex-1 text-sm font-semibold">{e.question}</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral">{categoryLabel(e.category)}</Badge>
                      {e.tooShort && <Badge tone="warning">Too short</Badge>}
                      <Badge tone={SOURCE_TONE[kind]}>{SOURCE_LABEL[kind]}</Badge>
                    </div>
                  </div>
                  <Field label="Answer" htmlFor={`qa-${e.id}`} hint={kind === 'review' ? 'Check this one. No form uses it until you do.' : e.tooShort ? 'This says too little for the question, so no form uses it. Add a sentence or two.' : undefined}>
                    <Textarea id={`qa-${e.id}`} className="min-h-16" value={value} onChange={(ev) => setDrafts((d) => ({ ...d, [e.id]: ev.target.value }))} />
                  </Field>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      Used {e.usageCount} time{e.usageCount === 1 ? '' : 's'}
                    </p>
                    <div className="flex gap-2">
                      <Button size="sm" aria-label={`${kind === 'review' ? 'Use this' : 'Save'} answer to ${e.question}`} disabled={kind === 'review' ? !value.trim() : !changed} loading={save.isPending && save.variables?.id === e.id} onClick={() => save.mutate(e)}>
                        {kind === 'review' ? 'Use this' : 'Save'}
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Delete answer to ${e.question}`} onClick={() => setRemoving(e)}>
                        <Trash2 className="size-4" aria-hidden />Delete
                      </Button>
                    </div>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete this answer?"
        description={removing ? `“${removing.question}” will be removed. We’ll ask you again if an application needs it.` : ''}
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </div>
  );
}
