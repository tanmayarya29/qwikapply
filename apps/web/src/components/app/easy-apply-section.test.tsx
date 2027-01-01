import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { EasyApplySettings } from './easy-apply-section';

vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return { ...real, api: { ...real.api, easyApply: { get: vi.fn(), set: vi.fn(), setAuto: vi.fn() }, reach: { get: vi.fn(), set: vi.fn() }, autopilot: { ...real.api.autopilot, get: vi.fn(), update: vi.fn() } } };
});

const status = { available: true, enabled: false, allowed: false, code: 'off', reason: '', nextAllowedAt: null, startedToday: 0, dailyLimit: 10, auto: false, autoNow: false, retryUrl: null, lastRun: null, rules: null };
const reach = { enabled: false, requestsToday: 0, messagesToday: 0, requestLimit: 5, messageLimit: 5, recent: [] };
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EasyApplySettings /></QueryClientProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.easyApply.get).mockResolvedValue(status);
  vi.mocked(api.reach.get).mockResolvedValue(reach);
  vi.mocked(api.easyApply.set).mockResolvedValue({ ...status, enabled: true });
  vi.mocked(api.autopilot.get).mockResolvedValue({
    dailyCap: 20, linkedinDailyCap: 10, linkedinMinGapSeconds: 240, linkedinOnlyMatching: true,
    limits: { linkedinDailyCap: { min: 1, max: 1000 }, linkedinMinGapSeconds: { min: 120, max: 3600 } },
  } as never);
});

it('turns on only after the warning is accepted, then shows the limits', async () => {
  show();
  await userEvent.click(await screen.findByRole('switch', { name: /Fill LinkedIn Easy Apply/ }));
  expect(api.easyApply.set).not.toHaveBeenCalled();
  const on = screen.getByRole('button', { name: 'Turn on Easy Apply' });
  expect(on).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(on);
  expect(api.easyApply.set).toHaveBeenCalledWith(true);
  expect(await screen.findByLabelText('Forms per day')).toHaveValue(10);
  expect(screen.queryByText('LinkedIn does not allow this')).not.toBeInTheDocument();
});

it('cannot be turned on while it is stopped for everyone', async () => {
  vi.mocked(api.easyApply.get).mockResolvedValue({ ...status, available: false });
  show();
  expect(await screen.findByRole('switch')).toBeDisabled();
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('off for everyone'));
});

it('applies by itself only after a warning of its own', async () => {
  vi.mocked(api.easyApply.get).mockResolvedValue({ ...status, enabled: true });
  vi.mocked(api.easyApply.setAuto).mockResolvedValue({ ...status, enabled: true, auto: true });
  show();
  await userEvent.click(await screen.findByRole('switch', { name: /Apply by itself/ }));
  expect(api.easyApply.setAuto).not.toHaveBeenCalled();
  const on = screen.getByRole('button', { name: 'Let it apply' });
  expect(on).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(on);
  expect(api.easyApply.setAuto).toHaveBeenCalledWith(true);
  await waitFor(() => expect(screen.getByRole('switch', { name: /Apply by itself/ })).toBeChecked());
  // Off needs no question.
  await userEvent.click(screen.getByRole('switch', { name: /Apply by itself/ }));
  expect(api.easyApply.setAuto).toHaveBeenLastCalledWith(false);
});

it('writes to people only after its warning, and lists whom it wrote to', async () => {
  const sent = { id: 'r1', kind: 'message', state: 'unconfirmed', name: 'Asha Rao', profileUrl: 'https://www.linkedin.com/in/asha/', createdAt: '2026-12-26T06:00:00Z', jobTitle: 'Backend Engineer', company: 'Acme' };
  vi.mocked(api.easyApply.get).mockResolvedValue({ ...status, enabled: true });
  vi.mocked(api.reach.set).mockResolvedValue({ ...reach, enabled: true, messagesToday: 1, recent: [sent] });
  show();
  await userEvent.click(await screen.findByRole('switch', { name: /Send connection requests/ }));
  expect(api.reach.set).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: 'Let it write to people' }));
  expect(api.reach.set).toHaveBeenCalledWith(true);
  expect(await screen.findByRole('link', { name: 'Asha Rao' })).toHaveAttribute('href', sent.profileUrl);
  expect(screen.getByRole('list', { name: 'Sent by itself' })).toHaveTextContent('Message to Asha Rao about Backend Engineer at Acme. LinkedIn did not confirm it');
  expect(screen.getByText(/1 of 5 messages/)).toBeInTheDocument();
});

it('shows what it did the last time it worked by itself', async () => {
  const lastRun = { at: new Date().toISOString(), note: 'No other job on this list fits (25 seen).', jobs: [{ title: 'Backend Engineer', company: 'Acme', why: 'Fit 40%, below 60%.' }] };
  vi.mocked(api.easyApply.get).mockResolvedValue({ ...status, enabled: true, auto: true, lastRun } as never);
  show();
  expect(await screen.findByText(/Backend Engineer at Acme/)).toBeInTheDocument();
  expect(screen.getByText('Fit 40%, below 60%.')).toBeInTheDocument();
  expect(screen.getByText(/25 seen/)).toBeInTheDocument();
});
