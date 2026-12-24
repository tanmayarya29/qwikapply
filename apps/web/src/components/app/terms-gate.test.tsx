import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TermsGate } from './terms-gate';
import { api, type User } from '@/lib/api';

const me = (needs: boolean): User => ({ id: 'u1', email: 'person@example.com', name: 'Test Person', role: 'user', avatarUrl: null, termsVersion: null, termsAcceptedAt: null, needsTermsAcceptance: needs });
const wrap = (u: User) => (
  <QueryClientProvider client={new QueryClient()}>
    <TermsGate me={u} />
  </QueryClientProvider>
);

describe('TermsGate', () => {
  it('is hidden when nothing needs accepting', () => {
    render(wrap(me(false)));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('blocks until accepted, then calls accept-terms', async () => {
    const spy = vi.spyOn(api, 'acceptTerms').mockResolvedValue({});
    render(wrap(me(true)));
    expect(screen.getByRole('dialog', { name: /updated our terms/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'I agree' }));
    await waitFor(() => expect(spy).toHaveBeenCalled());
  });
});
