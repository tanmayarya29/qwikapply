import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { JobSitesView, toJobSite } from './job-sites-view';

vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return {
    ...real,
    api: {
      ...real.api,
      siteApply: { get: vi.fn(async () => []), set: vi.fn(async () => []) }, jobSites: { get: vi.fn(), companyPosting: vi.fn(async () => ({ applicationId: 'a1' })), applied: vi.fn(async () => ({ applicationId: 'a2' })) },
      jobs: { ...real.api.jobs, apply: vi.fn(async () => ({})) },
      profile: { ...real.api.profile, check: vi.fn(), site: vi.fn(async () => ({ on: false, waiting: false, readAt: null, partial: false, check: null, missing: null })) },
    },
  };
});

const job = (id: string, title: string, o = {}) => ({ id, title, company: 'Acme', location: 'Pune', url: 'https://mail.google.com/mail/#search/x', opensEmail: true, skills: [], emailedAt: new Date().toISOString(), matchesRole: false, companyPosting: null, ...o });
const sites = (naukri: unknown[] = [], mailConnected = true) =>
  vi.mocked(api.jobSites.get).mockResolvedValue({ mailConnected, sites: [{ site: 'instahyre', jobs: [] }, { site: 'naukri', jobs: naukri }, { site: 'foundit', jobs: [] }] } as never);
const base = { hasResume: true, jobsCompared: 3, headline: 'SRE | Go', headlineLimit: 250, about: 'I run systems.', aboutLimit: null, skills: [{ skill: 'Go', jobs: 2 }], score: null, findings: [] };

function Page({ start }: { start: string }) {
  const [site, setSite] = useState(toJobSite(start));
  return <JobSitesView site={site} onSite={setSite} />;
}
const show = (start = 'naukri') => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page start={start} /></QueryClientProvider>);

it('applies only where the company lists the job itself, and tracks the others when the user says so', async () => {
  vi.mocked(api.profile.check).mockResolvedValue(base as never);
  sites([job('1', 'SRE', { companyPosting: { title: 'SRE', location: 'Pune', url: 'https://jobs.lever.co/acme/1' } }), job('2', 'Tester')]);
  show();
  expect(await screen.findByRole('link', { name: /SRE \(opens the email in Gmail\)/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Apply for me: Tester' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Apply for me: SRE' }));
  expect(api.jobSites.companyPosting).toHaveBeenCalledWith('1');
  expect(api.jobs.apply).toHaveBeenCalledWith('a1', false);
  await userEvent.click(screen.getByRole('button', { name: 'I applied: Tester' }));
  expect(api.jobSites.applied).toHaveBeenCalledWith('2');
});

it('checks a pasted profile and says what to fix', async () => {
  sites();
  vi.mocked(api.profile.check).mockImplementation(async (_s, mine) => (mine ? { ...base, score: 62, findings: [{ ok: false, title: 'Notice period', detail: 'Fill it in.' }, { ok: true, title: 'Education', detail: 'It’s there.' }] } : base) as never);
  show();
  await userEvent.type(await screen.findByLabelText('Your Naukri profile'), 'my page');
  await userEvent.click(screen.getByRole('button', { name: 'Check my profile' }));
  const result = (await screen.findByRole('heading', { name: '62 out of 100' })).closest('section')!;
  expect(within(result).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Notice period, to fix. Fill it in.', 'Education. It’s there.']);
  expect(api.profile.check).toHaveBeenLastCalledWith('naukri', 'my page');
  expect(screen.getByText('8 of 250 characters')).toBeInTheDocument();
});

it('starts each site afresh, and asks for the mailbox when none is connected', async () => {
  vi.mocked(api.profile.check).mockResolvedValue(base as never);
  sites([], false);
  show('nonsense');
  expect(await screen.findByRole('link', { name: 'Connect the Gmail' })).toHaveAttribute('href', '/connections#email');
  await userEvent.type(await screen.findByLabelText('Your Instahyre profile'), 'abc');
  await userEvent.click(screen.getByRole('tab', { name: 'Foundit' }));
  expect(await screen.findByLabelText('Your Foundit profile')).toHaveValue('');
});

const own = (o = {}) => ({ site: 'instahyre', available: true, enabled: false, allowed: false, reason: '', nextAllowedAt: null, startedToday: 0, dailyLimit: 10, signedIn: null, checkedAt: null, ...o });

it('keeps applying on the site itself from accounts that may not', async () => {
  vi.mocked(api.profile.check).mockResolvedValue(base as never);
  vi.mocked(api.siteApply.get).mockResolvedValue([own({ available: false })] as never);
  sites();
  show('instahyre');
  expect(await screen.findByText(/so we can’t apply there/)).toBeInTheDocument();
  expect(screen.queryByRole('switch')).not.toBeInTheDocument();
});

it('turns applying on only after the warning is accepted', async () => {
  vi.mocked(api.profile.check).mockResolvedValue(base as never);
  vi.mocked(api.siteApply.get).mockResolvedValue([own()] as never);
  sites();
  show('instahyre');
  await userEvent.click(await screen.findByRole('switch', { name: /Apply on Instahyre by itself/ }));
  expect(screen.queryByText(/so we can’t apply there/)).not.toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Read my profile' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Let it apply' })).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox', { name: /could lose my Instahyre account/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Let it apply' }));
  expect(api.siteApply.set).toHaveBeenCalledWith('instahyre', true);
});
