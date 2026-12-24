import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InboxItemCard } from './inbox-item-card';
import type { InboxItem, InboxQuestion } from '@/lib/api';

vi.mock('@/lib/queries', async (orig) => ({
  ...(await orig<typeof import('@/lib/queries')>()),
  useProfile: () => ({ data: { firstName: 'Jane', lastName: 'Example' } }),
}));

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
  it('signature-only items drop the reuse line, link the job page and prefill the name', () => {
    renderCard(item([{ key: 'nda', label: 'Review the NDA', fieldType: 'text', required: true, signature: true }]));
    expect(screen.queryByText(/Answer once/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Read the agreement on the job page/ })).toHaveAttribute('href', 'https://example.com/job');
    expect(screen.getByRole('textbox')).toHaveValue('Jane Example');
  });
  it('ordinary items keep the reuse line', () => {
    renderCard(item([{ key: 'why', label: 'Why us?', fieldType: 'text', required: true }]));
    expect(screen.getByText(/Answer once/)).toBeInTheDocument();
  });
});
