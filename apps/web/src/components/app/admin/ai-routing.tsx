'use client';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { api, type AiProviderModels, type AiRouting, type RouteEntry } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { Card, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Button } from '@/components/ui/button';

const TASKS: Record<string, string> = {
  resume_parse: 'Reading resumes',
  resume_tailor: 'Tailoring resumes',
  jd_analysis: 'Understanding job descriptions',
  ats_score: 'Scoring resumes against jobs',
  page_classify: 'Recognising application pages',
  click_target: 'Choosing what to click',
  field_decision: 'Deciding form answers',
  qa_match: 'Matching saved answers',
  qa_agent: 'Writing new answers',
  draft: 'Writing drafts for you to approve',
  login_selectors: 'Finding sign-in fields',
  job_extract: 'Reading job listings',
  company_intel: 'Company research',
  job_match: 'Matching jobs to you',
  supervisor: 'Supervising applications',
  grounding_check: 'Checking resume claims',
  modal_detect: 'Spotting pop-ups',
  pagination: 'Moving through result pages',
  embedding: 'Search embeddings',
};
const taskLabel = (t: string) => TASKS[t] ?? t.replace(/_/g, ' ');
const SEP = '::';
const keyOf = (e: RouteEntry) => `${e.provider}${SEP}${e.model}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type Options = { value: string; label: string }[];

function buildOptions(models: AiProviderModels[]): Options {
  return models.flatMap((p) =>
    p.models.map((m) => ({ value: `${p.provider}${SEP}${m.id}`, label: `${p.provider} / ${m.name || m.id}${m.inCooldown ? ' (paused, rate limited)' : ''}` })),
  );
}

function ChainEditor({ name, chain, options, onChange }: { name: string; chain: RouteEntry[]; options: Options; onChange: (c: RouteEntry[]) => void }) {
  const [results, setResults] = useState<Record<string, string>>({});
  const test = useMutation({
    mutationFn: (e: RouteEntry) => api.admin.testModel(e.provider, e.model),
    onSuccess: (r, e) => {
      const msg = r.ok ? `Working (${r.latencyMs} ms)` : `Failed: ${r.error}`;
      setResults((x) => ({ ...x, [keyOf(e)]: msg }));
      (r.ok ? toast.success : toast.error)(`${e.provider} / ${e.model}: ${msg}`);
    },
    onError: (err, e) => {
      const msg = `Failed: ${errorMessage(err)}`;
      setResults((x) => ({ ...x, [keyOf(e)]: msg }));
      toast.error(`${e.provider} / ${e.model}: ${msg}`);
    },
  });
  const testing = test.isPending ? keyOf(test.variables) : null;

  const set = (i: number, value: string) => {
    const [provider, ...rest] = value.split(SEP);
    onChange(chain.map((c, j) => (j === i ? { provider, model: rest.join(SEP) } : c)));
  };
  const move = (i: number, d: -1 | 1) => {
    const next = [...chain];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };

  return (
    <ol className="space-y-2">
      {chain.map((e, i) => {
        const k = keyOf(e);
        const opts = options.some((o) => o.value === k) ? options : [{ value: k, label: `${e.provider} / ${e.model} (not available)` }, ...options];
        return (
          <li key={i} className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-5 text-xs text-muted-foreground">{i + 1}.</span>
              <Select aria-label={`${name}: choice ${i + 1}`} className="min-w-0 flex-1 basis-56" value={k} onChange={(ev) => set(i, ev.target.value)}>
                {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
              <Button size="sm" variant="outline" loading={testing === k} onClick={() => test.mutate(e)} aria-label={`Test ${e.provider} / ${e.model}`}>
                Test
              </Button>
              <Button size="icon" variant="ghost" disabled={i === 0} aria-label="Move up" onClick={() => move(i, -1)}><ArrowUp className="size-4" /></Button>
              <Button size="icon" variant="ghost" disabled={i === chain.length - 1} aria-label="Move down" onClick={() => move(i, 1)}><ArrowDown className="size-4" /></Button>
              <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => onChange(chain.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
            </div>
            {results[k] && <p className="pl-7 text-xs text-muted-foreground" role="status">{results[k]}</p>}
          </li>
        );
      })}
      <li>
        <Button
          size="sm"
          variant="secondary"
          disabled={options.length === 0}
          onClick={() => {
            const [provider, ...rest] = (options.find((o) => !chain.some((c) => keyOf(c) === o.value)) ?? options[0]).value.split(SEP);
            onChange([...chain, { provider, model: rest.join(SEP) }]);
          }}
        >
          <Plus className="size-4" aria-hidden /> Add a fallback
        </Button>
      </li>
    </ol>
  );
}

function Editor({ initial, models }: { initial: AiRouting; models: AiProviderModels[] }) {
  const qc = useQueryClient();
  const options = useMemo(() => buildOptions(models), [models]);
  const [def, setDef] = useState<RouteEntry[]>(initial.default);
  const [tasks, setTasks] = useState<Record<string, RouteEntry[]>>(initial.tasks ?? {});
  const dirty = !same(def, initial.default) || !same(tasks, initial.tasks ?? {});
  const unconfigured = models.filter((p) => !p.isConfigured).map((p) => p.provider);

  const save = useMutation({
    mutationFn: () => api.admin.saveRouting({ ...initial, default: def, tasks }),
    onSuccess: (data) => {
      toast.success('AI routing saved.');
      qc.setQueryData(['admin', 'routing'], data);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const taskIds = Array.from(new Set([...Object.keys(TASKS), ...Object.keys(tasks)]));

  return (
    <div className="space-y-6">
      {unconfigured.length > 0 && (
        <p className="text-sm text-muted-foreground">No key is set for: {unconfigured.join(', ')}. Their models are not listed.</p>
      )}
      <Card className="p-4">
        <h2 className="text-lg font-semibold">Default order</h2>
        <p className="mb-3 text-sm text-muted-foreground">Used for everything unless a task below has its own order. If the first choice fails, the next one is tried.</p>
        <ChainEditor name="Default" chain={def} options={options} onChange={setDef} />
      </Card>

      <section aria-labelledby="tasks-h">
        <h2 id="tasks-h" className="mb-2 text-lg font-semibold">Per-task overrides</h2>
        <div className="space-y-3">
          {taskIds.map((t) => {
            const custom = tasks[t];
            return (
              <Card key={t} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">{taskLabel(t)}</h3>
                    <p className="text-xs text-muted-foreground">{custom ? 'Has its own order' : 'Uses the default order'}</p>
                  </div>
                  {custom ? (
                    <Button size="sm" variant="outline" onClick={() => setTasks((x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== t)))}>Use default</Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setTasks((x) => ({ ...x, [t]: [...def] }))}>Customize</Button>
                  )}
                </div>
                {custom && (
                  <div className="mt-3">
                    <ChainEditor name={taskLabel(t)} chain={custom} options={options} onChange={(c) => setTasks((x) => ({ ...x, [t]: c }))} />
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      </section>

      <div className="sticky bottom-20 flex items-center justify-end gap-3 rounded-xl border border-border bg-card p-3 md:bottom-4">
        <span className="text-sm text-muted-foreground">{dirty ? 'You have unsaved changes.' : 'Everything is saved.'}</span>
        <Button disabled={!dirty || def.length === 0} loading={save.isPending} onClick={() => save.mutate()}>
          Save changes
        </Button>
      </div>
    </div>
  );
}

export function AdminAiView() {
  const models = useQuery({ queryKey: ['admin', 'models'], queryFn: api.admin.models });
  const routing = useQuery({ queryKey: ['admin', 'routing'], queryFn: api.admin.routing });
  const err = models.error ?? routing.error;
  return (
    <>
      <PageHeader title="AI routing" description="Choose which AI models do the work, and in what order." />
      {models.isPending || routing.isPending ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-40" />
          <Skeleton className="h-24" />
        </div>
      ) : err || !models.data || !routing.data ? (
        <ErrorState message={errorMessage(err)} onRetry={() => { models.refetch(); routing.refetch(); }} />
      ) : (
        <Editor key={JSON.stringify(routing.data)} initial={routing.data} models={models.data} />
      )}
    </>
  );
}
