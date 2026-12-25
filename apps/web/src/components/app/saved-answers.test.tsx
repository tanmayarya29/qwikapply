import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SavedAnswers, filterAnswers, sourceKind } from './saved-answers';
import type { QAEntry } from '@/lib/api';

const entry = (o: Partial<QAEntry>): QAEntry => ({
  id: 'x', userId: 'u', question: 'Q', answer: 'A', category: 'custom', source: 'user', tooShort: false, usageCount: 0, lastUsedAt: null,
  createdAt: '2026-01-01T00:00:00Z' as never, updatedAt: '2026-01-01T00:00:00Z' as never, ...o,
});
const data: QAEntry[] = [
  entry({ id: '1', question: 'Are you open to relocating?', answer: 'No', category: 'preferences', source: 'user', usageCount: 3 }),
  entry({ id: '2', question: 'Notice period?', answer: '2 weeks', category: 'logistics', source: 'ai', usageCount: 1 }),
  entry({ id: '3', question: 'Favourite language?', answer: '', category: 'custom', source: 'pending_review' }),
];

const list = vi.fn();
const update = vi.fn();
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { qa: { list: () => list(), update: (...a: unknown[]) => update(...a), remove: vi.fn() } } }));

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><SavedAnswers /></QueryClientProvider>);
}

describe('filterAnswers', () => {
  it('searches question and answer, case-insensitively', () => {
    expect(filterAnswers(data, { search: 'RELOCAT', category: 'all', source: 'all' }).map((e) => e.id)).toEqual(['1']);
    expect(filterAnswers(data, { search: '2 weeks', category: 'all', source: 'all' }).map((e) => e.id)).toEqual(['2']);
  });
  it('filters by topic and by who wrote it', () => {
    expect(filterAnswers(data, { search: '', category: 'logistics', source: 'all' }).map((e) => e.id)).toEqual(['2']);
    expect(filterAnswers(data, { search: '', category: 'all', source: 'review' }).map((e) => e.id)).toEqual(['3']);
    expect(filterAnswers(data, { search: '', category: 'all', source: 'ai' }).map((e) => e.id)).toEqual(['2']);
  });
  it('maps stored sources to kinds', () => {
    expect(sourceKind('ai_generated')).toBe('ai');
    expect(sourceKind('pending_review')).toBe('review');
  });
});

describe('SavedAnswers', () => {
  beforeEach(() => { list.mockReset(); update.mockReset(); });

  it('shows an empty state', async () => {
    list.mockResolvedValue([]);
    renderIt();
    expect(await screen.findByText('No saved answers yet')).toBeInTheDocument();
  });

  it('lists answers with usage, and narrows by search and the review filter', async () => {
    list.mockResolvedValue(data);
    renderIt();
    expect(await screen.findByText('Used 3 times')).toBeInTheDocument();
    expect(screen.getByText('Used 1 time')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search' }), 'notice');
    expect(screen.getByText('Showing 1 of 3 answers')).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Who wrote it' }), 'review');
    expect(screen.getByText('Showing 1 of 3 answers')).toBeInTheDocument();
    expect(screen.getByText('Favourite language?')).toBeInTheDocument();
  });

  it('edits inline and saves all changed answers at once', async () => {
    list.mockResolvedValue(data);
    update.mockImplementation(async (id: string, d: { answer: string }) => ({ ...data.find((e) => e.id === id)!, answer: d.answer, source: 'user' }));
    renderIt();
    await screen.findByText('Notice period?');
    const save = screen.getByRole('button', { name: /Save all changes/ });
    expect(save).toBeDisabled();
    const boxes = screen.getAllByRole('textbox', { name: 'Answer' });
    await userEvent.clear(boxes[1]);
    await userEvent.type(boxes[1], '1 month');
    await userEvent.type(boxes[2], 'TypeScript');
    await userEvent.click(screen.getByRole('button', { name: 'Save all changes (2)' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update).toHaveBeenCalledWith('2', { answer: '1 month' });
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(3);
  });

  it('imported answers can be used as they are, one by one or all at once', async () => {
    list.mockResolvedValue([entry({ id: '7', question: 'Years with Go?', answer: '4', source: 'pending_review' }), entry({ id: '8', question: 'Empty one?', answer: '', source: 'pending_review' }), data[0]]);
    update.mockImplementation(async (id: string, d: { answer: string }) => entry({ id, answer: d.answer, source: 'user' }));
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Check them' }));
    expect(screen.getByRole('button', { name: /Use this answer to Empty one/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Use this answer' }));
    await waitFor(() => expect(update.mock.calls).toEqual([['7', { answer: '4' }]]));
  });
});
