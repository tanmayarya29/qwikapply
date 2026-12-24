import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { JobPreferencesFormBody, combinationCount, graduationYearsError, legacyLevel, parseMaxYears, parseSalary, presetFields, toUpdate, toValues } from './job-preferences-form';

const update = vi.fn();
const run = vi.fn();
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { preferences: { update: (...a: unknown[]) => update(...a) }, matching: { run: () => run() } },
}));

const base = {
  roles: ['Designer'], locations: [] as string[], remoteOnly: false, workModes: [], employmentTypes: [], experienceLevel: null, salaryMin: null, includeKeywords: [], excludeKeywords: [],
  experienceLevels: [], maxYearsRequired: null, graduationYears: [], postedWithin: 'month', searchAllCombinations: false, sendLevelFilter: true,
} as unknown as Parameters<typeof toValues>[0];
const initial = toValues(base);
const renderIt = (scanSearches?: number, init = initial) => render(<QueryClientProvider client={new QueryClient()}><JobPreferencesFormBody initial={init} scanSearches={scanSearches} /></QueryClientProvider>);
const SAVE = 'Save and refresh matches';

describe('job preferences helpers', () => {
  it('parses salary text', () => {
    expect(parseSalary('')).toEqual({ ok: true, value: 0 });
    expect(parseSalary('$90,000')).toEqual({ ok: true, value: 90000 });
    expect(parseSalary('lots').ok).toBe(false);
  });
  it('sends roles and locations as comma-separated text', () => {
    expect(toUpdate({ ...initial, roles: ['A', 'B'], locations: ['Berlin'], salaryMin: '70000' })).toMatchObject({ roles: 'A, B', locations: 'Berlin', salaryMin: 70000 });
  });
});

describe('experience helpers', () => {
  it('validates max years 0-15 or blank', () => {
    expect(parseMaxYears('')).toEqual({ ok: true, value: null });
    expect(parseMaxYears('0')).toEqual({ ok: true, value: 0 });
    expect(parseMaxYears('15')).toEqual({ ok: true, value: 15 });
    expect(parseMaxYears('16').ok).toBe(false);
    expect(parseMaxYears('-1').ok).toBe(false);
    expect(parseMaxYears('2.5').ok).toBe(false);
  });
  it('validates graduation years: 4 digits, 2000-2100, max 6', () => {
    expect(graduationYearsError(['2025', '2026'])).toBeUndefined();
    expect(graduationYearsError(['1999'])).toBeTruthy();
    expect(graduationYearsError(['2101'])).toBeTruthy();
    expect(graduationYearsError(['26'])).toBeTruthy();
    expect(graduationYearsError(['2020', '2021', '2022', '2023', '2024', '2025'])).toBeUndefined();
    expect(graduationYearsError(['2020', '2021', '2022', '2023', '2024', '2025', '2026'])).toMatch(/up to 6/i);
  });
  it('presets use the clock', () => {
    const now = new Date('2027-03-01T00:00:00Z');
    expect(presetFields('fresher', now)).toEqual({ experienceLevels: ['internship', 'entry'], maxYears: '1', graduationYears: ['2026', '2027'] });
    expect(presetFields('early', now)).toEqual({ experienceLevels: ['entry', 'associate'], maxYears: '2', graduationYears: [] });
    expect(presetFields('experienced', now)).toEqual({ experienceLevels: [], maxYears: '', graduationYears: [] });
  });
  it('counts distinct roles x places, case-insensitively', () => {
    expect(combinationCount(['Designer', ' designer ', 'Engineer'], ['Berlin', 'berlin', 'Paris'])).toEqual({ roles: 2, places: 2, total: 4 });
    expect(combinationCount(['A', 'B'], [])).toEqual({ roles: 2, places: 0, total: 2 });
    expect(combinationCount([], ['Berlin']).total).toBe(0);
  });
  it('pre-selects a level from the legacy value only when no levels are saved', () => {
    expect(legacyLevel('Entry')).toEqual(['entry']);
    expect(legacyLevel('Senior')).toEqual(['mid_senior']);
    expect(legacyLevel('whatever')).toEqual([]);
    expect(toValues({ ...base, experienceLevel: 'Entry' }).experienceLevels).toEqual(['entry']);
    expect(toValues({ ...base, experienceLevel: 'Entry', experienceLevels: ['director'] }).experienceLevels).toEqual(['director']);
  });
  it('builds the PATCH payload with the new fields', () => {
    const v = { ...initial, experienceLevels: ['entry' as const], maxYears: '1', graduationYears: ['2025', '2026'], postedWithin: 'week' as const, searchAllCombinations: true, sendLevelFilter: false };
    expect(toUpdate(v)).toEqual({
      roles: 'Designer', locations: '', workModes: [], employmentTypes: [], experienceLevels: ['entry'], maxYearsRequired: 1,
      graduationYears: [2025, 2026], postedWithin: 'week', searchAllCombinations: true, sendLevelFilter: false,
      salaryMin: 0, includeKeywords: [], excludeKeywords: [],
    });
    expect(toUpdate(initial)).toMatchObject({ maxYearsRequired: null, graduationYears: [], postedWithin: 'month', sendLevelFilter: true });
  });
});

describe('JobPreferencesFormBody', () => {
  beforeEach(() => { update.mockReset(); run.mockReset(); update.mockResolvedValue({}); run.mockResolvedValue({ started: true }); });

  it('keeps Save off until something changes', () => {
    renderIt();
    expect(screen.getByRole('button', { name: 'Save and refresh matches' })).toBeDisabled();
  });

  it('adds chips, saves, then re-runs matching', async () => {
    renderIt();
    await userEvent.type(screen.getByLabelText('Words to avoid'), 'unpaid{Enter}');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Remote' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save and refresh matches' }));
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ excludeKeywords: ['unpaid'], workModes: ['remote'], roles: 'Designer' }));
  });

  it('rejects a salary that is not a number', async () => {
    renderIt();
    await userEvent.type(screen.getByLabelText('Lowest yearly salary'), 'lots');
    await userEvent.click(screen.getByRole('button', { name: 'Save and refresh matches' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a number');
    expect(update).not.toHaveBeenCalled();
  });

  it('fills the fields from a preset, and saves what it filled', async () => {
    renderIt();
    await userEvent.click(screen.getByRole('button', { name: 'Fresher / new graduate' }));
    const levels = within(screen.getByRole('group', { name: 'Experience levels' }));
    expect(levels.getByRole('checkbox', { name: 'Internship' })).toBeChecked();
    expect(levels.getByRole('checkbox', { name: 'Entry level' })).toBeChecked();
    expect(screen.getByLabelText(/Skip jobs that ask for more than/)).toHaveValue(1);
    const y = new Date().getFullYear();
    expect(screen.getByText(String(y))).toBeInTheDocument();
    expect(screen.getByText(String(y - 1))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ experienceLevels: ['internship', 'entry'], maxYearsRequired: 1, graduationYears: [y - 1, y] })));
  });

  it('No limit clears the years box and sends null', async () => {
    renderIt(undefined, toValues({ ...base, maxYearsRequired: 3 }));
    const box = screen.getByLabelText(/Skip jobs that ask for more than/);
    expect(box).toHaveValue(3);
    await userEvent.click(screen.getByRole('checkbox', { name: 'No limit' }));
    expect(box).toHaveValue(null);
    await userEvent.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ maxYearsRequired: null })));
  });

  it('blocks Save for an out-of-range number of years or a bad graduation year', async () => {
    renderIt();
    await userEvent.click(screen.getByRole('checkbox', { name: 'No limit' }));
    const box = screen.getByLabelText(/Skip jobs that ask for more than/);
    await userEvent.clear(box);
    await userEvent.type(box, '20');
    expect(await screen.findByRole('alert')).toHaveTextContent('0 to 15');
    expect(box).toHaveAttribute('aria-invalid', 'true');
    await userEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(update).not.toHaveBeenCalled();
    await userEvent.clear(box);
    await userEvent.type(box, '2');
    await userEvent.type(screen.getByLabelText('My graduation year(s)'), '1999{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('1999');
    await userEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(update).not.toHaveBeenCalled();
  });

  it('allows at most 6 graduation years', async () => {
    renderIt();
    const input = screen.getByLabelText('My graduation year(s)');
    await userEvent.type(input, '2020,2021,2022,2023,2024,2025,2026,');
    expect(await screen.findByRole('alert')).toHaveTextContent('up to 6');
  });

  it('shows the combination preview using the saved searches per scan', async () => {
    renderIt(5, toValues({ ...base, roles: ['Designer', 'designer', 'Engineer'], locations: ['Berlin', 'Paris', 'Rome', 'Oslo', 'Kyiv', 'Riga'] }));
    expect(screen.queryByText(/covers everything/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: /Search every combination/ }));
    const p = screen.getByRole('status');
    expect(p).toHaveTextContent('Your 2 roles × 6 places = about 12 searches.');
    expect(p).toHaveTextContent('We run 5 per scan, so it covers everything in about 3 scans.');
  });

  it('sends posted-within and the toggles', async () => {
    renderIt();
    await userEvent.selectOptions(screen.getByLabelText('Posted within'), 'day');
    await userEvent.click(screen.getByRole('switch', { name: /LinkedIn’s level and job-type filters/ }));
    await userEvent.click(screen.getByRole('button', { name: SAVE }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ postedWithin: 'day', sendLevelFilter: false })));
  });
});
