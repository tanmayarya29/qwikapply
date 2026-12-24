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
      jobLeads: { ...real.api.jobLeads, list: vi.fn() },
      preferences: { ...real.api.preferences, get: vi.fn(async () => ({ roles: ['SRE'], locations: ['Pune'] })) },
      outreach: { ...real.api.outreach, list: vi.fn(async () => [{ id: 'o1', status: 'draft' }, { id: 'o2', status: 'sent' }]) },
      applications: { ...real.api.applications, list: vi.fn() },
      easyApply: { ...real.api.easyApply, get: vi.fn(async () => ({ available: true, enabled: false, startedToday: 0, dailyLimit: 10 })) },
    },
  };
});

const lead = (id: string, source: string, title: string) => ({ id, source, title, company: 'Acme', location: '', url: 'https://example.com', emailedAt: new Date().toISOString() });
const app = (id: string, title: string, easyApplyStartedAt: string | null) => ({ id, status: 'applied', easyApplyStartedAt, job: { title, company: { name: 'Acme' } } });

function Page() {
  const [tab, setTab] = useState<LinkedInTab>('jobs');
  return <LinkedInView tab={tab} onTab={setTab} />;
}
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);

it('shows LinkedIn alerts and searches only, and how many messages wait', async () => {
  vi.mocked(api.jobLeads.list).mockResolvedValue([lead('1', 'linkedin', 'From LinkedIn'), lead('2', 'indeed', 'From Indeed')] as never);
  show();
  expect(await screen.findByText(/From LinkedIn/)).toBeInTheDocument();
  expect(screen.queryByText(/From Indeed/)).not.toBeInTheDocument();
  expect(await screen.findByRole('link', { name: /SRE in Pune/ })).toHaveAttribute('href', expect.stringContaining('f_TPR=r86400'));
  expect(screen.queryByText('Company job pages')).not.toBeInTheDocument();
  expect(await screen.findByRole('tab', { name: /^Messages\s*1$/ })).toBeInTheDocument();
});

it('says how to get alerts when there are none', async () => {
  vi.mocked(api.jobLeads.list).mockResolvedValue([]);
  show();
  expect(await screen.findByText(/None in the last 7 days/)).toBeInTheDocument();
});

it('lists only Easy Apply forms, newest first', async () => {
  vi.mocked(api.jobLeads.list).mockResolvedValue([]);
  vi.mocked(api.applications.list).mockResolvedValue([app('1', 'Older', '2026-12-01T10:00:00Z'), app('2', 'Company site', null), app('3', 'Newer', '2026-12-02T10:00:00Z')] as never);
  show();
  await userEvent.click(screen.getByRole('tab', { name: 'Easy Apply' }));
  await screen.findByText('Newer');
  const rows = within(screen.getByRole('region', { name: 'Forms filled so far' })).getAllByRole('button');
  expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Newer'), expect.stringContaining('Older')]);
});

it('opens Find jobs for an unknown tab', () => expect(toLinkedInTab('nope')).toBe('jobs'));
