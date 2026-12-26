import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnAi } from '@/lib/api';

const { get, save } = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/api', async (original) => {
  const real = await original<typeof import('@/lib/api')>();
  return { ...real, api: { ...real.api, ownAi: { ...real.api.ownAi, get, save } } };
});
import { ModelsView, comparisonInWords } from './models-view';

const connection = (id: string, over = {}) => ({ id, on: false, ready: true, problem: null, needsKey: false, keyHint: null, models: [{ id: `${id}-1`, name: `${id}-1`, restingUntil: null }], ...over });
const data = (over: Partial<OwnAi> = {}) => ({
  available: true,
  connections: [connection('gemini', { on: true, models: [{ id: 'auto', name: 'x', restingUntil: null }] }), connection('ollama', { on: true }), connection('claude_code'), connection('groq', { needsKey: true, ready: false, problem: 'Add your key first.' })],
  work: [{ kind: 'scoring', chain: [{ provider: 'gemini', model: 'auto' }, { provider: 'ollama', model: 'ollama-1' }], custom: false }],
  claudeDailyCap: 20, claudeUsedToday: 3, comparison: null, ...over,
}) as unknown as OwnAi;
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ModelsView /></QueryClientProvider>);

describe('AI models page', () => {
  beforeEach(() => { get.mockReset().mockResolvedValue(data()); save.mockReset().mockImplementation(async () => data()); });

  it('says beside the switch where the resume goes, and switches on only that one', async () => {
    show();
    const claude = await screen.findByRole('switch', { name: 'Use Your Claude plan' });
    expect(claude.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/Your resume and the job go to Anthropic/)).toBeTruthy();
    fireEvent.click(claude);
    await waitFor(() => expect(save.mock.calls[0][0]).toEqual({ on: { claude_code: true } }));
  });
  it('changes the order, and offers only connections that are on', async () => {
    show();
    const list = await screen.findByRole('list', { name: 'Order for scoring jobs' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(within(list).getByRole('button', { name: /Move The model on this Mac: ollama-1 up/ }));
    await waitFor(() => expect(save.mock.calls[0][0]).toEqual({ kind: 'scoring', chain: [{ provider: 'ollama', model: 'ollama-1' }, { provider: 'gemini', model: 'auto' }] }));
    expect(screen.queryByRole('combobox', { name: 'Add a model for scoring jobs' })).toBeNull();
  });
  it('shows nothing to choose to anyone but the owner', async () => {
    get.mockResolvedValue(data({ available: false, connections: [], work: [] }));
    show();
    expect(await screen.findByText('Nothing to choose here')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
  });
  it('explains a comparison', () => {
    const r = { state: 'done', provider: 'ollama', model: 'm', jobs: 12, scored: 11, passes: 60, averageGap: 9, sameSide: 10, tooKind: 1, secondsPerJob: 6.5 } as const;
    expect(comparisonInWords(r)).toBe('It agreed on 10 of 11 jobs about whether they fit, and its scores were 9 points apart on average. It would have let 1 through that were turned down before. It left out 1. It took about 6.5 seconds a job.');
  });
});
