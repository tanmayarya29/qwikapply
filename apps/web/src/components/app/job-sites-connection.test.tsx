import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { JobSitesConnection } from './job-sites-connection';

vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return { ...real, api: { ...real.api, siteApply: { get: vi.fn(async () => []), set: vi.fn(async () => []) }, jobSites: { get: vi.fn() } } };
});
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><JobSitesConnection /></QueryClientProvider>);
const sites = [{ site: 'instahyre', jobs: [{ emailedAt: new Date().toISOString() }] }, { site: 'naukri', jobs: [] }, { site: 'foundit', jobs: [] }];

it('says which sites send jobs, and what to do about the others', async () => {
  vi.mocked(api.jobSites.get).mockResolvedValue({ mailConnected: true, sites } as never);
  show();
  expect(await screen.findByText(/Connected by email\. 1 job to look at/)).toBeInTheDocument();
  expect(screen.getByText(/turn on job alerts on Naukri/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Jobs and profile check for Foundit' })).toHaveAttribute('href', '/job-sites?site=foundit');
});

it('does not claim a connection without a mailbox', async () => {
  vi.mocked(api.jobSites.get).mockResolvedValue({ mailConnected: false, sites } as never);
  show();
  expect(await screen.findAllByRole('link', { name: 'Connect it' })).toHaveLength(3);
  expect(screen.queryByText(/Connected by email/)).not.toBeInTheDocument();
});
