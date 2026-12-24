import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { AiWaiting, backAt } from './ai-waiting';

vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return { ...real, api: { ...real.api, autopilot: { ...real.api.autopilot, aiStatus: vi.fn() } } };
});
const show = () => render(<QueryClientProvider client={new QueryClient()}><AiWaiting /></QueryClientProvider>);

it('says when AI is back and how many jobs wait', async () => {
  vi.mocked(api.autopilot.aiStatus).mockResolvedValue({ configured: true, availableAt: new Date(Date.now() + 3600_000).toISOString(), waiting: 166 } as never);
  show();
  expect(await screen.findByRole('status')).toHaveTextContent(/used up until about .+166 jobs are waiting/);
});

it('says nothing while AI is available', async () => {
  vi.mocked(api.autopilot.aiStatus).mockResolvedValue({ configured: true, availableAt: null, waiting: 5 });
  show();
  await waitFor(() => expect(api.autopilot.aiStatus).toHaveBeenCalled());
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('names the day only when it is not today', () => {
  const now = new Date(2026, 11, 24, 20, 0);
  expect(backAt(new Date(2026, 11, 24, 21, 30), now)).not.toMatch(/Thu/);
  expect(backAt(new Date(2026, 11, 25, 13, 30), now)).toMatch(/Fri/);
});
