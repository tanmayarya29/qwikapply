import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OutreachCard } from './outreach-card';
import type { Outreach } from '@/lib/api';

const update = vi.fn(async () => ({}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { outreach: { update: (...a: unknown[]) => update(...(a as [])) } },
}));
beforeEach(() => vi.clearAllMocks());

const message = (o: Partial<Outreach> = {}): Outreach => ({
  id: 'o1', applicationId: 'a1', kind: 'connection', text: 'Hello', maxLength: 10, status: 'draft', sentAt: null,
  createdAt: new Date().toISOString() as never, job: { title: 'Eng', url: 'https://example.com', company: 'Acme', matchScore: 80, matchReason: null, fromPost: false, hiringEmail: null }, ...o,
});
const show = (m: Outreach) => render(<QueryClientProvider client={new QueryClient()}><OutreachCard message={m} /></QueryClientProvider>);

describe('OutreachCard', () => {
  it('marks as sent together with the edited text', async () => {
    show(message());
    await userEvent.type(screen.getByRole('textbox', { name: 'Connection request' }), '!!');
    await userEvent.click(screen.getByRole('button', { name: /I’ve sent it/ }));
    await waitFor(() => expect(update).toHaveBeenLastCalledWith('o1', { status: 'sent', text: 'Hello!!' }));
  });
  it('blocks a message over the limit and says by how much', async () => {
    show(message());
    await userEvent.type(screen.getByRole('textbox'), '1234567');
    expect(screen.getByText('2 characters too long')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /I’ve sent it/ })).toBeDisabled();
    await userEvent.tab();
    expect(update).not.toHaveBeenCalled();
  });
  it('a sent message can only be marked as replied', () => {
    show(message({ status: 'sent', sentAt: new Date().toISOString() as never }));
    expect(screen.getByRole('textbox')).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'They replied' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /I’ve sent it/ })).not.toBeInTheDocument();
  });
});
