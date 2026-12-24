import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { KnownPeopleBadge, KnownPeoplePanel } from './known-people';

const mocks = vi.hoisted(() => ({ summary: vi.fn(), companies: vi.fn(), forApplication: vi.fn(), setAsked: vi.fn() }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { linkedInConnections: mocks } }));

const person = (o = {}) => ({ id: 'p1', name: 'Priya Shah', position: 'Engineer', company: 'Acme, Inc.', profileUrl: 'https://www.linkedin.com/in/priya', connectedOn: null, sameCompany: true, message: 'Hi Priya,', askedAt: null, ...o });
const show = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
beforeEach(() => {
  mocks.summary.mockResolvedValue({ people: 3, uploadedAt: '2026-12-24T00:00:00Z' });
  mocks.companies.mockResolvedValue([{ company: 'Acme', people: 2, possible: 0 }, { company: 'Zeta', people: 0, possible: 1 }]);
  mocks.setAsked.mockReset().mockResolvedValue(person({ askedAt: '2026-12-24T00:00:00Z' }));
});

it('counts people on a job, and is unsure about similar names', async () => {
  show(<><KnownPeopleBadge company="Acme" /><KnownPeopleBadge company="Zeta" /><KnownPeopleBadge company="Other" /></>);
  expect(await screen.findByText('You know 2 people here')).toBeInTheDocument();
  expect(screen.getByText('You may know 1 person here')).toBeInTheDocument();
});

it('copies the message, links to the person’s own profile, and marks it only when the user says so', async () => {
  const user = userEvent.setup();
  mocks.forApplication.mockResolvedValue([person(), person({ id: 'p2', name: 'Ravi Kumar', company: 'Acme India', sameCompany: false })]);
  show(<KnownPeoplePanel applicationId="a1" company="Acme" />);
  await user.click(await screen.findByRole('button', { name: 'Ask for a referral: Priya Shah' }));
  const link = screen.getByRole('link', { name: /Copy and open their profile/ });
  expect(link).toHaveAttribute('href', 'https://www.linkedin.com/in/priya');
  await user.click(link);
  expect(await navigator.clipboard.readText()).toBe('Hi Priya,');
  expect(mocks.setAsked).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'I’ve sent it' }));
  await waitFor(() => expect(mocks.setAsked).toHaveBeenCalledWith('a1', 'p1', true));
  expect(screen.getByText(/similar name/)).toBeInTheDocument();
});

it('asks for the file when there is none', async () => {
  mocks.summary.mockResolvedValue({ people: 0, uploadedAt: null });
  show(<KnownPeoplePanel applicationId="a1" company="Acme" />);
  expect(await screen.findByRole('link', { name: 'Upload your LinkedIn connections' })).toHaveAttribute('href', '/connections#linkedin');
});
