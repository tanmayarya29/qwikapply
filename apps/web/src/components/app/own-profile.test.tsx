import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { OwnProfile } from './own-profile';

vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return { ...real, api: { ...real.api, profile: { ...real.api.profile, site: vi.fn(), readSite: vi.fn(), stopSite: vi.fn(), addSkills: vi.fn() } } };
});
const off = { on: false, waiting: false, readAt: null, partial: false, check: null, missing: null };
const read = {
  on: true, waiting: false, readAt: new Date().toISOString(), partial: false,
  check: { hasResume: true, score: 72, jobsCompared: 3, findings: [{ ok: false, title: 'Work history', detail: 'Add Acme.' }] },
  missing: { skills: [{ skill: 'Temporal', jobs: 2 }, { skill: 'Cucumber', jobs: 0 }], jobs: [{ title: 'Intern', company: 'Beta', dates: '2023' }] },
};
const show = () => render(<QueryClientProvider client={new QueryClient()}><OwnProfile site="linkedin" name="LinkedIn" /></QueryClientProvider>);

it('reads the profile once the user asks, and says it is on its way', async () => {
  vi.mocked(api.profile.site).mockResolvedValue(off as never);
  vi.mocked(api.profile.readSite).mockResolvedValue({ ...off, on: true, waiting: true } as never);
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Read my profile' }));
  expect(await screen.findByText(/Waiting for the extension/)).toBeInTheDocument();
});

it('shows the check, and adds only the skills the user ticks', async () => {
  vi.mocked(api.profile.site).mockResolvedValue(read as never);
  vi.mocked(api.profile.addSkills).mockResolvedValue({ ...read, missing: null } as never);
  show();
  expect(await screen.findByText('72 out of 100')).toBeInTheDocument();
  expect(screen.getByText('Intern at Beta, 2023')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add to my resume' })).toBeDisabled();
  await userEvent.click(screen.getByRole('checkbox', { name: /Temporal/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Add to my resume' }));
  expect(api.profile.addSkills).toHaveBeenCalledWith('linkedin', ['Temporal']);
});
