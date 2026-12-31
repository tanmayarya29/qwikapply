'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, optionalApi, type OwnAi, type OwnAiConnection, type OwnAiWork, type RouteEntry, type ScoreComparison } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Select, Switch } from '@/components/ui/form';
import { backAt } from './ai-waiting';
import { CheckButton } from './check-button';

type Id = OwnAiConnection['id'];

const ABOUT: Record<Id, { name: string; what: string; keyPage?: string }> = {
  gemini: { name: 'Google Gemini', what: 'Free, with a limit for each day. On the free plan Google may use what it is sent, your resume included, to improve its products.' },
  ollama: { name: 'The model on this Mac', what: 'Free and without a limit. Nothing leaves this Mac. Slower, and less clever than the others.' },
  claude_code: { name: 'Your Claude plan', what: 'Your resume and the job go to Anthropic. It takes from the same limits as your own Claude use, up to the daily cap below.' },
  groq: { name: 'Groq', what: 'Your resume and the job go to Groq. Fast and free, with a small limit for each day. Needs your own key.', keyPage: 'https://console.groq.com/keys' },
  openrouter: { name: 'OpenRouter', what: 'Your resume and the job go to OpenRouter and the company that runs the model. Only free models, and only companies that say they don’t keep what they are sent. Needs your own key.', keyPage: 'https://openrouter.ai/settings/keys' },
};

const WORK: Record<OwnAiWork['kind'], { name: string; what: string }> = {
  scoring: { name: 'Scoring jobs', what: 'How well each job fits you. Autopilot applies only to scored jobs.' },
  answers: { name: 'Answers on forms', what: 'These go to employers.' },
  drafts: { name: 'Drafts', what: 'Longer answers, follow-ups and interview notes that you read before they are used.' },
  resume: { name: 'Your resume', what: 'Reading it, fitting it to a job, and checking that nothing is made up.' },
  reading: { name: 'Reading web pages', what: 'Finding the right fields and buttons on job sites.' },
};

const SEP = '::';
const keyOf = (e: RouteEntry) => `${e.provider}${SEP}${e.model}`;
const entryOf = (v: string): RouteEntry => ({ provider: v.slice(0, v.indexOf(SEP)), model: v.slice(v.indexOf(SEP) + SEP.length) });
const nameOf = (c: OwnAiConnection, model: string) => (model === 'auto' ? `${ABOUT[c.id].name}, the usual models` : `${ABOUT[c.id].name}: ${c.models.find((m) => m.id === model)?.name ?? model}`);

function useSave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.ownAi.save,
    onSuccess: (data) => {
      qc.setQueryData<OwnAi>(keys.ownAi, data);
      void qc.invalidateQueries({ queryKey: keys.aiStatus });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

function KeyForm({ c }: { c: OwnAiConnection }) {
  const qc = useQueryClient();
  const [key, setKey] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: keys.ownAi });
  const save = useMutation({
    mutationFn: () => optionalApi.aiKeys.set(c.id, key.trim()),
    onSuccess: () => { toast.success('Key saved. It’s stored encrypted.'); setKey(''); void refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => optionalApi.aiKeys.remove(c.id),
    onSuccess: () => { toast('Key removed.'); void refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (c.keyHint) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span>Key ending in {c.keyHint}</span>
        <Button variant="ghost" size="sm" loading={remove.isPending} onClick={() => remove.mutate()}>Remove</Button>
      </div>
    );
  }
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (key.trim().length >= 16) save.mutate(); else toast.error('That key looks too short.'); }}>
      <div className="min-w-0 flex-1 basis-56">
        <label htmlFor={`key-${c.id}`} className="mb-1 block text-sm font-medium">
          Key from <a className="text-primary underline" href={ABOUT[c.id].keyPage} target="_blank" rel="noreferrer">{ABOUT[c.id].name}</a>
        </label>
        <Input id={`key-${c.id}`} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
      </div>
      <Button type="submit" loading={save.isPending}>Save key</Button>
    </form>
  );
}

function ClaudeCap({ cap, used }: { cap: number; used: number }) {
  const save = useSave();
  const [value, setValue] = useState(String(cap));
  const n = Number(value);
  const good = Number.isInteger(n) && n >= 1 && n <= 200;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (good) save.mutate({ claudeDailyCap: n }, { onSuccess: () => toast.success('Daily cap saved.') }); }}>
      <div>
        <label htmlFor="claude-cap" className="mb-1 block text-sm font-medium">Questions a day, at most</label>
        <Input id="claude-cap" type="number" min={1} max={200} className="w-28" value={value} onChange={(e) => setValue(e.target.value)} />
      </div>
      <Button type="submit" variant="outline" disabled={!good || n === cap} loading={save.isPending}>Save</Button>
      <p className="pb-2 text-sm text-muted-foreground">{used} used today</p>
    </form>
  );
}

function status(c: OwnAiConnection): { text: string; tone: 'neutral' | 'success' | 'warning' } {
  if (!c.on) return { text: 'Off', tone: 'neutral' };
  if (!c.ready) return { text: 'Not ready', tone: 'warning' };
  return { text: 'On', tone: 'success' };
}

function Connection({ c, data }: { c: OwnAiConnection; data: OwnAi }) {
  const save = useSave();
  const about = ABOUT[c.id];
  const s = status(c);
  const resting = c.models.filter((m) => m.restingUntil);
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">{about.name} <Badge tone={s.tone}>{s.text}</Badge></h3>
          <p className="mt-1 text-sm text-muted-foreground">{about.what}</p>
        </div>
        <Switch label={`Use ${about.name}`} checked={c.on} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ on: { [c.id]: on } })} />
      </div>
      {c.problem && <p className="text-sm text-warning">{c.problem}</p>}
      {resting.map((m) => <p key={m.id} className="text-sm text-warning">{m.name} is used up until about {backAt(m.restingUntil!)}.</p>)}
      {c.id === 'claude_code' && data.claudeUsedToday >= data.claudeDailyCap && <p className="text-sm text-warning">Today’s cap is reached. It starts again at midnight.</p>}
      {c.needsKey && <KeyForm c={c} />}
      {c.id === 'claude_code' && <ClaudeCap key={data.claudeDailyCap} cap={data.claudeDailyCap} used={data.claudeUsedToday} />}
      {c.ready && c.models.length > 0 && <CheckButton label="Test" check={() => api.ownAi.test(c.id, c.models[0].id)} />}
    </Card>
  );
}

function Order({ work, connections }: { work: OwnAiWork; connections: OwnAiConnection[] }) {
  const save = useSave();
  const about = WORK[work.kind];
  const byId = new Map<string, OwnAiConnection>(connections.map((c) => [c.id, c]));
  const options = connections.filter((c) => c.on).flatMap((c) => c.models.map((m) => ({ value: `${c.id}${SEP}${m.id}`, label: nameOf(c, m.id) })));
  const unused = options.filter((o) => !work.chain.some((e) => keyOf(e) === o.value));
  const set = (chain: RouteEntry[]) => save.mutate({ kind: work.kind, chain });
  const move = (i: number, d: -1 | 1) => {
    const next = [...work.chain];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    set(next);
  };
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{about.name}</h3>
          <p className="text-xs text-muted-foreground">{about.what}</p>
        </div>
        {work.custom && <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => set([])}>Back to the usual order</Button>}
      </div>
      <ol className="space-y-2" aria-label={`Order for ${about.name.toLowerCase()}`}>
        {work.chain.map((e, i) => {
          const c = byId.get(e.provider);
          const label = c ? nameOf(c, e.model) : keyOf(e);
          const resting = c?.models.find((m) => m.id === e.model)?.restingUntil;
          return (
            <li key={keyOf(e)} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-5 text-xs text-muted-foreground" aria-hidden>{i + 1}.</span>
              <span className="min-w-0 flex-1 break-words">
                {label}
                {c && !c.on && <span className="text-muted-foreground"> (off, so it is skipped)</span>}
                {resting && <span className="text-warning"> (used up until about {backAt(resting)})</span>}
              </span>
              <Button size="icon" variant="ghost" disabled={i === 0 || save.isPending} aria-label={`Move ${label} up`} onClick={() => move(i, -1)}><ArrowUp className="size-4" /></Button>
              <Button size="icon" variant="ghost" disabled={i === work.chain.length - 1 || save.isPending} aria-label={`Move ${label} down`} onClick={() => move(i, 1)}><ArrowDown className="size-4" /></Button>
              <Button size="icon" variant="ghost" disabled={work.chain.length === 1 || save.isPending} aria-label={`Remove ${label}`} onClick={() => set(work.chain.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
            </li>
          );
        })}
      </ol>
      {unused.length > 0 && work.chain.length < 10 && (
        <Select aria-label={`Add a model for ${about.name.toLowerCase()}`} value="" disabled={save.isPending} onChange={(e) => e.target.value && set([...work.chain, entryOf(e.target.value)])}>
          <option value="">Add a model at the end…</option>
          {unused.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      )}
    </Card>
  );
}

/** What a comparison means for the user, in a sentence or two. */
export function comparisonInWords(r: ScoreComparison): string {
  if (r.state === 'running') return 'Scoring a few jobs again. This can take some minutes; you can leave this page.';
  if (r.state === 'failed') return r.problem ?? 'It did not work.';
  const missing = r.jobs! - r.scored!;
  return [
    `It agreed on ${r.sameSide} of ${r.scored} jobs about whether they fit, and its scores were ${r.averageGap} points apart on average.`,
    r.tooKind ? `It would have let ${r.tooKind} through that were turned down before.` : 'It let nothing through that was turned down before.',
    missing ? `It left out ${missing}.` : '',
    `It took about ${r.secondsPerJob} seconds a job.`,
  ].filter(Boolean).join(' ');
}

function Compare({ data }: { data: OwnAi }) {
  const qc = useQueryClient();
  const options = data.connections
    .filter((c) => c.ready && (c.on || c.id === 'ollama'))
    .flatMap((c) => c.models.filter((m) => m.id !== 'auto').map((m) => ({ value: `${c.id}${SEP}${m.id}`, label: nameOf(c, m.id), local: c.id === 'ollama' })))
    .sort((a, b) => Number(b.local) - Number(a.local));
  const [picked, setPicked] = useState('');
  const value = options.some((o) => o.value === picked) ? picked : options[0]?.value;
  const run = useMutation({
    mutationFn: () => { const e = entryOf(value!); return api.ownAi.compare(e.provider as Id, e.model); },
    onSuccess: (d) => qc.setQueryData<OwnAi>(keys.ownAi, d),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!value) return null;
  const r = data.comparison;
  const tested = r && data.connections.find((c) => c.id === r.provider);
  return (
    <section aria-labelledby="compare-h" className="space-y-3">
      <div>
        <h2 id="compare-h" className="text-lg font-semibold">Is a model good enough at scoring?</h2>
        <p className="text-sm text-muted-foreground">Scores 12 jobs again that already have a score, and shows how far apart the two are. No score is changed.</p>
      </div>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Model to compare" className="min-w-0 flex-1 basis-56" value={value} onChange={(e) => setPicked(e.target.value)}>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Button variant="outline" loading={run.isPending || r?.state === 'running'} onClick={() => run.mutate()}>Compare</Button>
        </div>
        <div role="status">
          {r && <p className="text-sm"><strong>{tested ? nameOf(tested, r.model) : r.model}.</strong> {comparisonInWords(r)}</p>}
        </div>
      </Card>
    </section>
  );
}

export function ModelsView() {
  const q = useQuery({ queryKey: keys.ownAi, queryFn: api.ownAi.get, refetchInterval: (x) => (x.state.data?.comparison?.state === 'running' ? 5000 : 60_000) });
  return (
    <>
      <PageHeader title="AI models" description="Choose which AI does the work, and what takes over when one is used up." />
      {q.isPending ? (
        <div className="space-y-3" aria-busy="true"><Skeleton className="h-28" /><Skeleton className="h-28" /></div>
      ) : !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : !q.data.available ? (
        <EmptyState title="Nothing to choose here" description="Only the owner of the computer QwikApply runs on can choose its AI models." />
      ) : (
        <div className="space-y-10">
          <section aria-labelledby="connections-h" className="space-y-3">
            <h2 id="connections-h" className="text-lg font-semibold">Connections</h2>
            {q.data.connections.map((c) => <Connection key={c.id} c={c} data={q.data} />)}
          </section>
          <section aria-labelledby="order-h" className="space-y-3">
            <div>
              <h2 id="order-h" className="text-lg font-semibold">Who does what</h2>
              <p className="text-sm text-muted-foreground">
                The first one does the work. When it is used up or fails, the next one takes over, and the first one is used again as soon as its limit is back. When all are used up, the work waits.
                Finding similar jobs always uses Gemini.
              </p>
            </div>
            {q.data.work.map((w) => <Order key={w.kind} work={w} connections={q.data.connections} />)}
          </section>
          <Compare data={q.data} />
        </div>
      )}
    </>
  );
}
