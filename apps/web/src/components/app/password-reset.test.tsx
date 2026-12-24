import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ForgotPasswordForm, ResetPasswordForm } from './password-reset';

const show = (ui: React.ReactNode) => render(<StrictMode><QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider></StrictMode>);
afterEach(() => { vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

describe('password reset pages', () => {
  it('says so when the server cannot send email', async () => {
    vi.spyOn(api.password, 'forgot').mockResolvedValue({ emailAvailable: false });
    show(<ForgotPasswordForm />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
    expect(await screen.findByText(/can’t send email yet/)).toBeTruthy();
  });

  it('takes the token out of the address and uses it', async () => {
    const reset = vi.spyOn(api.password, 'reset').mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    window.history.replaceState(null, '', '/reset-password#abc.def');
    show(<ResetPasswordForm />);
    expect(window.location.hash).toBe('');
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'a-new-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText(/signed out on every device/)).toBeTruthy();
    expect(reset).toHaveBeenCalledWith('abc.def', 'a-new-password');
  });

  it('asks for a new link when the token is missing', async () => {
    window.history.replaceState(null, '', '/reset-password');
    show(<ResetPasswordForm />);
    expect(await screen.findByText(/link is incomplete/)).toBeTruthy();
  });
});
