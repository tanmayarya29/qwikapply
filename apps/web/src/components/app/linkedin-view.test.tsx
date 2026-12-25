import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { LinkedInView, toLinkedInTab, type LinkedInTab } from './linkedin-view';

vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return {
    ...real,
    api: {
      ...real.api,
      jobLeads: { ...real.api.jobLeads, dismiss: vi.fn(async () => undefined) },
      linkedin: { discover: vi.fn() },
      preferences: { ...real.api.preferences, get: vi.fn(async () => ({ roles: ['SRE'], locations: ['Pune'] })) },
      outreach: { ...real.api.outreach, list: vi.fn(async () => [{ id: 'o1', status: 'draft' }, { id: 'o2', status: 'sent' }]) },
      applications: { ...real.api.applications, list: vi.fn() },
      easyApply: { ...real.api.easyApply, get: vi.fn(async () => ({ available: true, enabled: false, startedToday: 0, dailyLimit: 10 })), set: vi.fn(async () => ({ available: true, enabled: true, startedToday: 0, dailyLimit: 10 })) },
      autopilot: { ...real.api.autopilot, get: vi.fn(() => new Promise(() => undefined)) },
    },
  };
});

const lead = (id: string, title: string, o = {}) => ({ id, source: 'linkedin', title, company: 'Acme', location: '', url: `https://www.linkedin.com/jobs/view/${id}/`, emailedAt: new Date().toISOString(), visa: null, matchesRole: false, ...o });
const found = (o: object = {}, code = 'ok') =>
  vi.mocked(api.linkedin.discover).mockResolvedValue({ searchUrl: 'https://www.linkedin.com/jobs/search/?f_AL=true', setupUrl: '', jobs: [], withoutVisa: 0, easyApply: { code, reason: '', startedToday: 2, dailyLimit: 10 }, ...o } as never);
const app = (id: string, title: string, easyApplyStartedAt: string | null) => ({ id, status: 'applied', easyApplyStartedAt, job: { title, company: { name: 'Acme' } } });

function Page() {
  const [tab, setTab] = useState<LinkedInTab>('jobs');
  return <LinkedInView tab={tab} onTab={setTab} />;
}
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);

it('opens the LinkedIn search with one button, and lists the jobs found with what is known about visas', async () => {
  found({ jobs: [lead('1', 'SRE', { matchesRole: true, visa: 'may_sponsor' }), lead('2', 'Tester')], withoutVisa: 1 });
  show();
  expect(await screen.findByRole('link', { name: /Discover and apply/ })).toHaveAttribute('href', 'https://www.linkedin.com/jobs/search/?f_AL=true');
  expect(screen.getByText(/2 of 10 forms used today/)).toBeInTheDocument();
  expect(screen.getByText('Matches your role')).toBeInTheDocument();
  expect(screen.getByText('Employer may sponsor a visa')).toBeInTheDocument();
  expect(screen.getByText(/1 job abroad is left out/)).toBeInTheDocument();
  expect(await screen.findByRole('link', { name: /SRE in Pune/ })).toHaveAttribute('href', expect.stringContaining('f_TPR=r86400'));
  expect(await screen.findByRole('tab', { name: /^Messages\s*1$/ })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Hide Tester' }));
  expect(screen.queryByText(/Tester/)).not.toBeInTheDocument();
});

it('with Easy Apply off, the button leads to the warning, and back once it is accepted', async () => {
  found({}, 'off');
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Discover and apply' }));
  expect(await screen.findByText('LinkedIn does not allow this')).toBeInTheDocument();
  expect(api.easyApply.set).not.toHaveBeenCalled();
  found();
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: 'Turn on Easy Apply' }));
  expect(await screen.findByRole('link', { name: /Discover and apply/ })).toBeInTheDocument();
});

it('says how to get alerts when there are none', async () => {
  found();
  show();
  expect(await screen.findByText(/None in the last 7 days/)).toBeInTheDocument();
});

it('lists only Easy Apply forms, newest first', async () => {
  found();
  vi.mocked(api.applications.list).mockResolvedValue([app('1', 'Older', '2026-12-01T10:00:00Z'), app('2', 'Company site', null), app('3', 'Newer', '2026-12-02T10:00:00Z')] as never);
  show();
  await userEvent.click(screen.getByRole('tab', { name: 'Easy Apply' }));
  await screen.findByText('Newer');
  const rows = within(screen.getByRole('region', { name: 'Forms filled so far' })).getAllByRole('button');
  expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Newer'), expect.stringContaining('Older')]);
});

it('opens Find jobs for an unknown tab', () => expect(toLinkedInTab('nope')).toBe('jobs'));
