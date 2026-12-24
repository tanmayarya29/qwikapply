import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InboxItemCard } from './inbox-item-card';
import type { InboxItem, InboxQuestion } from '@/lib/api';

const setStatus = vi.fn(async () => ({}));
const dismiss = vi.fn(async () => ({}));
const answer = vi.fn();
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: {
    applications: { setStatus: (...a: unknown[]) => setStatus(...(a as [])) },
    inbox: { dismiss: (...a: unknown[]) => dismiss(...(a as [])), answer: (...a: unknown[]) => answer(...a) },
  },
}));
beforeEach(() => vi.clearAllMocks());

const item = (questions: InboxQuestion[]): InboxItem =>
  ({
    id: 'i1',
    kind: 'question',
    status: 'open',
    title: '1 question',
    createdAt: new Date().toISOString(),
    payload: { questions },
    application: { job: { title: 'Eng', url: 'https://example.com/job', company: { name: 'Acme' } } },
  }) as unknown as InboxItem;

const renderCard = (i: InboxItem) =>
  render(<QueryClientProvider client={new QueryClient()}><InboxItemCard item={i} /></QueryClientProvider>);

describe('InboxItemCard question items', () => {
  it('promises to reuse the answer', () => {
    renderCard(item([{ key: 'why', label: 'Why us?', fieldType: 'text', required: true }]));
    expect(screen.getByText(/Answer once/)).toBeInTheDocument();
  });
});

describe('InboxItemCard: a form with questions only the user may answer', () => {
  const parked = {
    id: 'i2', kind: 'login', status: 'open', applicationId: 'a1', title: 'Finish in your browser: Eng at Acme', createdAt: new Date().toISOString(),
    payload: { reason: 'user_only_questions', url: 'https://example.com/apply', message: 'This form has a question only you should answer.', onlyYou: ['Will you require visa sponsorship?'] },
  } as unknown as InboxItem;

  it('lists them, links the form and offers no retry', () => {
    renderCard(parked);
    expect(screen.getByText('Will you require visa sponsorship?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open the job page/ })).toHaveAttribute('href', 'https://example.com/apply');
    expect(screen.queryByRole('button', { name: /try again/ })).not.toBeInTheDocument();
  });
  it('“I’ve applied” marks the application and clears the item', async () => {
    renderCard(parked);
    await userEvent.click(screen.getByRole('button', { name: 'I’ve applied' }));
    await waitFor(() => expect(dismiss).toHaveBeenCalledWith('i2'));
    expect(setStatus).toHaveBeenCalledWith('a1', 'submitted');
    expect(answer).not.toHaveBeenCalled();
  });
});
