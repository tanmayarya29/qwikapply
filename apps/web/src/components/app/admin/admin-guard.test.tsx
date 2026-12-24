import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminGuard } from './admin-guard';
import { api, type User } from '@/lib/api';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const user = (role: User['role']): User => ({ id: 'u1', email: 'person@example.com', name: 'Test Person', role, avatarUrl: null, termsVersion: null, termsAcceptedAt: null, needsTermsAcceptance: false });

function renderGuard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AdminGuard>
        <p>Secret console</p>
      </AdminGuard>
    </QueryClientProvider>,
  );
}

describe('AdminGuard', () => {
  beforeEach(() => {
    replace.mockReset();
    vi.restoreAllMocks();
  });

  it('shows the console to admins', async () => {
    vi.spyOn(api, 'me').mockResolvedValue(user('admin'));
    renderGuard();
    expect(await screen.findByText('Secret console')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it('redirects regular users home and never renders the console', async () => {
    vi.spyOn(api, 'me').mockResolvedValue(user('user'));
    renderGuard();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(screen.queryByText('Secret console')).not.toBeInTheDocument();
  });

  it('shows an error with retry when the profile cannot be loaded', async () => {
    vi.spyOn(api, 'me').mockRejectedValue(new Error('boom'));
    renderGuard();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Secret console')).not.toBeInTheDocument();
  });
});
