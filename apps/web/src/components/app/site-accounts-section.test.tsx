import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { SiteAccountsSettings } from './site-accounts-section';

vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return { ...real, api: { ...real.api, siteAccounts: { get: vi.fn(), set: vi.fn() } } };
});

const status = { available: true, signIn: false, create: false, realSites: false, anySite: false, createHosts: [] };
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SiteAccountsSettings /></QueryClientProvider>);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.siteAccounts.get).mockResolvedValue(status);
  vi.mocked(api.siteAccounts.set).mockResolvedValue({ ...status, signIn: true });
});

it('turns each consent on by itself', async () => {
  show();
  await userEvent.click(await screen.findByRole('switch', { name: /Sign in with my saved logins/ }));
  expect(vi.mocked(api.siteAccounts.set).mock.calls[0][0]).toEqual({ signIn: true });
  expect(await screen.findByRole('switch', { name: /Create an account/ })).not.toBeChecked();
});

it('says that real sites are still closed', async () => {
  show();
  expect(await screen.findByText(/test pages only/)).toBeInTheDocument();
});

it('while stopped for everyone it can be turned off, not on', async () => {
  vi.mocked(api.siteAccounts.get).mockResolvedValue({ ...status, available: false, signIn: true });
  show();
  expect(await screen.findByRole('switch', { name: /Sign in with/ })).toBeEnabled();
  expect(screen.getByRole('switch', { name: /Create an account/ })).toBeDisabled();
});
