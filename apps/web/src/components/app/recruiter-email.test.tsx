import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { progress, RecruiterEmailCard } from './recruiter-email';
import type { RecruiterEmail } from '@/lib/api';

const calls: string[] = [];
const mocks = vi.hoisted(() => ({ update: vi.fn(), approve: vi.fn(), stop: vi.fn() }));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { recruiterEmails: mocks } }));
beforeEach(() => {
  calls.length = 0;
  for (const k of ['update', 'approve', 'stop'] as const) mocks[k].mockReset().mockImplementation(async () => { calls.push(k); return {}; });
});

const email = (o: Partial<RecruiterEmail> = {}): RecruiterEmail => ({
  id: 'e1', applicationId: 'a1', purpose: 'interest', toEmail: 'jobs@acme.example', addressSource: 'posting', subject: 'Role', body: 'Hello', followUps: ['One', 'Two'],
  attachResume: true, auto: false, status: 'draft', stopReason: null, error: null, sentCount: 0, lastSentAt: null, nextSendAt: null, createdAt: '2026-01-01T00:00:00Z' as never,
  optOut: 'Reply stop.', job: { title: 'Eng', company: 'Acme', url: 'https://example.com' }, ...o,
});
const show = (e: RecruiterEmail) => render(<QueryClientProvider client={new QueryClient()}><RecruiterEmailCard email={e} /></QueryClientProvider>);

describe('RecruiterEmailCard', () => {
  it('shows every word that goes out, and sends only after a second yes, with the edits saved first', async () => {
    show(email());
    expect(screen.getByText(/Reply stop\./)).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Email' }), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Remove this follow-up' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(calls).toEqual([]);
    expect(screen.getByRole('dialog')).toHaveTextContent('Send this to jobs@acme.example?');
    await userEvent.click(screen.getByRole('button', { name: 'Approve and send' }));
    await waitFor(() => expect(calls).toEqual(['update', 'approve']));
    expect(mocks.update).toHaveBeenCalledWith('e1', { body: 'Hello!', followUps: ['One'] });
  });
  it('does not approve when the edits could not be saved', async () => {
    mocks.update.mockRejectedValue(new Error('x'));
    show(email());
    await userEvent.type(screen.getByRole('textbox', { name: 'Subject' }), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Approve and send' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve and send' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.approve).not.toHaveBeenCalled();
  });
  it('a running conversation can be stopped; an uncertain one can’t be sent again', async () => {
    const { unmount } = show(email({ status: 'active', sentCount: 1, nextSendAt: '2026-12-29T10:00:00Z' as never }));
    await userEvent.click(screen.getByRole('button', { name: 'Stop follow-ups' }));
    await waitFor(() => expect(calls).toEqual(['stop']));
    unmount();
    show(email({ status: 'failed', error: 'unsure' }));
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(progress(email({ status: 'stopped', stopReason: 'opted_out' }))).toMatch(/won’t write to them again/);
  });
});
