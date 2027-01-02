// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedItem } from '@/lib/api';
import { ApplyMany } from './apply-many';

const applyMany = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (orig) => {
  const mod = await orig<typeof import('@/lib/api')>();
  return { ...mod, api: { ...mod.api, jobs: { ...mod.api.jobs, applyMany } } };
});

const item = (id: string, platform = 'greenhouse') => ({ id, job: { title: `Role ${id}`, platform, company: { name: 'Example Corp' } } }) as unknown as FeedItem;
const show = (items: FeedItem[]) => render(<QueryClientProvider client={new QueryClient()}><ApplyMany items={items} /></QueryClientProvider>);

describe('ApplyMany', () => {
  beforeEach(() => applyMany.mockReset());
  afterEach(cleanup);

  it('asks first, says what was left out and why, and adds it only on purpose', async () => {
    applyMany.mockResolvedValueOnce({ started: 1, failed: 0, leftOut: [{ applicationId: 'b', reason: 'company', message: 'You already have an application at Example Corp.' }] });
    applyMany.mockResolvedValueOnce({ started: 1, failed: 0, leftOut: [] });
    show([item('a'), item('b')]);
    fireEvent.click(screen.getByRole('button', { name: 'Apply to the 2 we can send for you' }));
    expect(applyMany).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('1 job left out because of your rules')).toBeTruthy();
    expect(screen.getByText('You already have an application at Example Corp.')).toBeTruthy();
    expect(applyMany).toHaveBeenCalledWith(['a', 'b'], false);
    fireEvent.click(screen.getByRole('button', { name: 'Apply to this one too' }));
    await waitFor(() => expect(applyMany).toHaveBeenLastCalledWith(['b'], true));
    await waitFor(() => expect(screen.queryByText(/left out/)).toBeNull());
  });

  it('has no button for a single job', () => {
    show([item('a')]);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
