'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, ApiError, type ExperienceLevelId, type JobPreferences, type PostedWithin } from '@/lib/api';
import { errorMessage, keys, useAutopilot } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Select, SwitchRow } from '@/components/ui/form';
import { ChipInput } from './chip-input';

export const WORK_MODES = [
  { value: 'remote', label: 'Remote' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'onsite', label: 'On-site' },
] as const;
export const EMPLOYMENT_TYPES = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'part_time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'internship', label: 'Internship' },
] as const;
export const EXPERIENCE_LEVELS: { value: ExperienceLevelId; label: string }[] = [
  { value: 'internship', label: 'Internship' },
  { value: 'entry', label: 'Entry level' },
  { value: 'associate', label: 'Associate' },
  { value: 'mid_senior', label: 'Mid-Senior' },
  { value: 'director', label: 'Director' },
  { value: 'executive', label: 'Executive' },
];
export const POSTED_WITHIN: { value: PostedWithin; label: string }[] = [
  { value: 'day', label: 'Last 24 hours' },
  { value: 'week', label: 'Last week' },
  { value: 'month', label: 'Last month' },
  { value: 'any', label: 'Any time (widest LinkedIn allows)' },
];
export const MAX_GRADUATION_YEARS = 6;
export const MAX_YEARS_LIMIT = 15;

export interface PrefValues {
  roles: string[];
  locations: string[];
  workModes: string[];
  employmentTypes: string[];
  experienceLevels: ExperienceLevelId[];
  /** Blank means no limit. */
  maxYears: string;
  /** Typed as text so a half-typed year can be shown and corrected. */
  graduationYears: string[];
  postedWithin: PostedWithin;
  searchAllCombinations: boolean;
  sendLevelFilter: boolean;
  salaryMin: string;
  includeKeywords: string[];
  excludeKeywords: string[];
}

/** The old single "Experience level" text, mapped to the new levels. */
export function legacyLevel(v: string | null | undefined): ExperienceLevelId[] {
  const t = (v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!t) return [];
  if (EXPERIENCE_LEVELS.some((l) => l.value === t)) return [t as ExperienceLevelId];
  const map: Record<string, ExperienceLevelId> = { mid: 'mid_senior', senior: 'mid_senior', lead: 'director', junior: 'entry', intern: 'internship' };
  return map[t] ? [map[t]] : [];
}

export function toValues(p: JobPreferences): PrefValues {
  const levels = p.experienceLevels?.length ? p.experienceLevels : legacyLevel(p.experienceLevel);
  return {
    roles: p.roles, locations: p.locations, workModes: p.workModes, employmentTypes: p.employmentTypes,
    experienceLevels: levels,
    maxYears: p.maxYearsRequired == null ? '' : String(p.maxYearsRequired),
    graduationYears: (p.graduationYears ?? []).map(String),
    postedWithin: p.postedWithin ?? 'month',
    searchAllCombinations: p.searchAllCombinations ?? false,
    sendLevelFilter: p.sendLevelFilter ?? true,
    salaryMin: p.salaryMin ? String(p.salaryMin) : '',
    includeKeywords: p.includeKeywords, excludeKeywords: p.excludeKeywords,
  };
}

/** Parses the salary box: blank means no minimum; anything else must be a whole number of 0 or more. */
export function parseSalary(v: string): { ok: true; value: number } | { ok: false } {
  const t = v.replace(/[,\s$]/g, '');
  if (!t) return { ok: true, value: 0 };
  return /^\d{1,8}$/.test(t) ? { ok: true, value: Number(t) } : { ok: false };
}

/** Blank is "no limit" (null). Otherwise a whole number from 0 to 15. */
export function parseMaxYears(v: string): { ok: true; value: number | null } | { ok: false } {
  const t = v.trim();
  if (!t) return { ok: true, value: null };
  if (!/^\d{1,2}$/.test(t)) return { ok: false };
  const n = Number(t);
  return n <= MAX_YEARS_LIMIT ? { ok: true, value: n } : { ok: false };
}

/** Error text for the graduation years, or undefined when they are fine. */
export function graduationYearsError(years: string[]): string | undefined {
  if (years.length > MAX_GRADUATION_YEARS) return `Add up to ${MAX_GRADUATION_YEARS} years.`;
  const bad = years.find((y) => !/^\d{4}$/.test(y) || Number(y) < 2000 || Number(y) > 2100);
  return bad ? `“${bad}” isn’t a year. Use 4 digits between 2000 and 2100, like 2026.` : undefined;
}

export type PrefProblems = { salary?: string; maxYears?: string; graduationYears?: string };
export function validatePrefs(v: PrefValues): PrefProblems {
  return {
    salary: parseSalary(v.salaryMin).ok ? undefined : 'Enter a number, like 90000',
    maxYears: parseMaxYears(v.maxYears).ok ? undefined : `Enter a whole number from 0 to ${MAX_YEARS_LIMIT}, or choose No limit.`,
    graduationYears: graduationYearsError(v.graduationYears),
  };
}

export type PresetId = 'fresher' | 'early' | 'experienced';
export const EXPERIENCE_PRESETS: { id: PresetId; label: string }[] = [
  { id: 'fresher', label: 'Fresher / new graduate' },
  { id: 'early', label: 'Early career (0–2 yrs)' },
  { id: 'experienced', label: 'Experienced (no limits)' },
];
/** The experience fields a preset fills in. Graduation years come from the clock: last year and this year. */
export function presetFields(id: PresetId, now: Date = new Date()): Pick<PrefValues, 'experienceLevels' | 'maxYears' | 'graduationYears'> {
  const y = now.getFullYear();
  if (id === 'fresher') return { experienceLevels: ['internship', 'entry'], maxYears: '1', graduationYears: [String(y - 1), String(y)] };
  if (id === 'early') return { experienceLevels: ['entry', 'associate'], maxYears: '2', graduationYears: [] };
  return { experienceLevels: [], maxYears: '', graduationYears: [] };
}

const norm = (s: string) => s.trim().toLowerCase();
const distinct = (a: string[]) => new Set(a.map(norm).filter(Boolean)).size;

/** How many searches "every role in every place" makes. No places means one search per role, anywhere. */
export function combinationCount(roles: string[], locations: string[]) {
  const r = distinct(roles);
  const l = distinct(locations);
  return { roles: r, places: l, total: r * Math.max(l, 1) };
}

/** The request body for the API. Roles and locations travel as comma-separated text. */
export function toUpdate(v: PrefValues) {
  const salary = parseSalary(v.salaryMin);
  const years = parseMaxYears(v.maxYears);
  return {
    roles: v.roles.join(', '),
    locations: v.locations.join(', '),
    workModes: v.workModes,
    employmentTypes: v.employmentTypes,
    experienceLevels: v.experienceLevels,
    maxYearsRequired: years.ok ? years.value : null,
    graduationYears: v.graduationYears.filter((y) => /^\d{4}$/.test(y)).map(Number),
    postedWithin: v.postedWithin,
    searchAllCombinations: v.searchAllCombinations,
    sendLevelFilter: v.sendLevelFilter,
    salaryMin: salary.ok ? salary.value : 0,
    includeKeywords: v.includeKeywords,
    excludeKeywords: v.excludeKeywords,
  };
}

function Checks({ legend, options, value, onChange }: { legend: string; options: readonly { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {options.map((o) => (
          <label key={o.value} className="inline-flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={value.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function CombinationPreview({ combos, scanSearches }: { combos: ReturnType<typeof combinationCount>; scanSearches?: number }) {
  const { roles, places, total } = combos;
  const placesText = places === 0 ? 'anywhere' : `${places} ${places === 1 ? 'place' : 'places'}`;
  return (
    <p role="status" className="rounded-lg bg-accent p-3 text-sm">
      {total === 0
        ? 'Add a role to see how many searches this makes.'
        : <>Your {roles} {roles === 1 ? 'role' : 'roles'} × {placesText} = about {total} {total === 1 ? 'search' : 'searches'}.
          {scanSearches && scanSearches > 0
            ? ` We run ${scanSearches} per scan, so it covers everything in about ${Math.ceil(total / scanSearches)} ${Math.ceil(total / scanSearches) === 1 ? 'scan' : 'scans'}.`
            : ''}</>}
    </p>
  );
}

export function JobPreferencesFormBody({ initial, onSaved, scanSearches }: { initial: PrefValues; onSaved?: (v: PrefValues) => void; scanSearches?: number }) {
  const qc = useQueryClient();
  const [v, setV] = useState<PrefValues>(initial);
  const [saved, setSaved] = useState<PrefValues>(initial);
  const [showProblems, setShowProblems] = useState(false);
  const problems = validatePrefs(v);
  const combos = combinationCount(v.roles, v.locations);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  const set = <K extends keyof PrefValues>(k: K, val: PrefValues[K]) => setV((o) => ({ ...o, [k]: val }));

  const save = useMutation({
    mutationFn: async () => {
      const prefs = await api.preferences.update(toUpdate(v));
      // New preferences can change which jobs fit, so look again. Matching may be rate limited; that's fine.
      let rematch: 'started' | 'recent' = 'started';
      try { await api.matching.run(); } catch (e) { if (e instanceof ApiError && e.status === 429) rematch = 'recent'; else throw e; }
      return { prefs, rematch };
    },
    onSuccess: ({ prefs, rematch }) => {
      qc.setQueryData(keys.preferences, prefs);
      setSaved(v);
      toast.success(rematch === 'started' ? 'Saved. We’re looking for new matches now.' : 'Saved. Matches were refreshed a moment ago, so new ones will show up soon.');
      onSaved?.(v);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (Object.values(problems).some(Boolean)) return setShowProblems(true);
        save.mutate();
      }}
    >
      <Card className="space-y-5 p-4">
        <Field label="Roles you want" htmlFor="pref-roles" hint="Press Enter after each one, like “Product Designer”.">
          <ChipInput id="pref-roles" values={v.roles} onChange={(x) => set('roles', x)} placeholder="Add a role" />
        </Field>
        <Field label="Locations" htmlFor="pref-locations" hint="Cities or countries. Leave empty for anywhere.">
          <ChipInput id="pref-locations" values={v.locations} onChange={(x) => set('locations', x)} placeholder="Add a place" />
        </Field>
        <Checks legend="Where you’ll work" options={WORK_MODES} value={v.workModes} onChange={(x) => set('workModes', x)} />
        <Checks legend="Kind of job" options={EMPLOYMENT_TYPES} value={v.employmentTypes} onChange={(x) => set('employmentTypes', x)} />
        <Field label="Lowest yearly salary" htmlFor="pref-salary" hint="Optional. In your own currency." error={showProblems ? problems.salary : undefined}>
          <Input id="pref-salary" inputMode="numeric" className="max-w-48" placeholder="90000" value={v.salaryMin} onChange={(e) => set('salaryMin', e.target.value)} />
        </Field>
        <Field label="Words you’d like to see" htmlFor="pref-include" hint="Jobs that mention these rank higher, like “design systems”.">
          <ChipInput id="pref-include" values={v.includeKeywords} onChange={(x) => set('includeKeywords', x)} placeholder="Add a word or phrase" />
        </Field>
        <Field label="Words to avoid" htmlFor="pref-exclude" hint="We skip jobs with these in the title or start of the description, like “unpaid”.">
          <ChipInput id="pref-exclude" values={v.excludeKeywords} onChange={(x) => set('excludeKeywords', x)} placeholder="Add a word or phrase" />
        </Field>
      </Card>

      <Card className="space-y-5 p-4">
        <fieldset className="space-y-5">
          <legend className="text-base font-semibold">Experience and graduation</legend>
          <div className="space-y-1.5">
            <p id="pref-presets-label" className="text-sm font-medium">Quick start</p>
            <div role="group" aria-labelledby="pref-presets-label" className="flex flex-wrap gap-2">
              {EXPERIENCE_PRESETS.map((p) => (
                <Button key={p.id} type="button" variant="outline" size="sm" onClick={() => setV((o) => ({ ...o, ...presetFields(p.id) }))}>{p.label}</Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Fills in the boxes below. Press Save to keep them.</p>
          </div>
          <Checks legend="Experience levels" options={EXPERIENCE_LEVELS} value={v.experienceLevels} onChange={(x) => set('experienceLevels', x as ExperienceLevelId[])} />
          <div className="space-y-1">
            <Field
              label="Skip jobs that ask for more than this many years of experience"
              htmlFor="pref-max-years"
              hint="Set 1 for 0–1 years roles. We read the job description and skip ones that ask for more."
              error={problems.maxYears}
            >
              <Input
                id="pref-max-years" type="number" inputMode="numeric" min={0} max={MAX_YEARS_LIMIT} className="max-w-28"
                placeholder="No limit" value={v.maxYears} onChange={(e) => set('maxYears', e.target.value)}
              />
            </Field>
            <label className="inline-flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4" checked={v.maxYears === ''} onChange={(e) => set('maxYears', e.target.checked ? '' : '1')} />
              No limit
            </label>
          </div>
          <Field
            label="My graduation year(s)"
            htmlFor="pref-grad-years"
            hint={`We skip jobs that say they’re for a different batch, like “class of 2025”. Jobs that don’t mention a year are kept. Up to ${MAX_GRADUATION_YEARS} years.`}
            error={problems.graduationYears}
          >
            <ChipInput id="pref-grad-years" values={v.graduationYears} onChange={(x) => set('graduationYears', x)} placeholder="Add a year, like 2026" max={MAX_GRADUATION_YEARS + 1} />
          </Field>
        </fieldset>
      </Card>

      <Card className="space-y-5 p-4">
        <fieldset className="space-y-4">
          <legend className="text-base font-semibold">How we search</legend>
          <Field label="Posted within" htmlFor="pref-posted">
            <Select id="pref-posted" className="max-w-56" value={v.postedWithin} onChange={(e) => set('postedWithin', e.target.value as PostedWithin)}>
              {POSTED_WITHIN.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <div>
            <SwitchRow
              title="Search every combination of my roles and places, one by one"
              description="Otherwise we run one broad search with all of them together."
              checked={v.searchAllCombinations}
              onCheckedChange={(x) => set('searchAllCombinations', x)}
            />
            {v.searchAllCombinations && <CombinationPreview combos={combos} scanSearches={scanSearches} />}
          </div>
          <SwitchRow
            title="Use LinkedIn’s level and job-type filters"
            description="If a filtered search finds nothing, we automatically try again without them."
            checked={v.sendLevelFilter}
            onCheckedChange={(x) => set('sendLevelFilter', x)}
          />
        </fieldset>
      </Card>
      <Button type="submit" loading={save.isPending} disabled={!dirty}>Save and refresh matches</Button>
    </form>
  );
}

export function JobPreferencesForm() {
  const q = useQuery({ queryKey: keys.preferences, queryFn: api.preferences.get });
  const auto = useAutopilot();
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  return <JobPreferencesFormBody initial={toValues(q.data!)} scanSearches={auto.data?.scanSearches} />;
}
