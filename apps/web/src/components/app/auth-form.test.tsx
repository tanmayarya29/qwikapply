import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthForm } from './auth-form';

async function fill(accept = true) {
  await userEvent.type(screen.getByLabelText('Your name'), 'Ada');
  await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
  await userEvent.type(screen.getByLabelText('Password'), 'password123');
  if (accept) await userEvent.click(screen.getByLabelText(/I agree to the/));
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('register referral code', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the referral code from ?ref', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ message: 'x' }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<AuthForm mode="register" referralCode="FRIEND1" />);
    await fill();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ mode: 'register', referralCode: 'FRIEND1' });
  });

  it('works without a referral code', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ message: 'x' }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<AuthForm mode="register" />);
    await fill();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).referralCode).toBeUndefined();
  });
});

describe('register terms checkbox', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('blocks submitting until the terms are accepted', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<AuthForm mode="register" />);
    await fill(false);
    expect(await screen.findByText(/agree to the Terms and Privacy Policy/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends acceptTerms: true when checked', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ message: 'x' }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<AuthForm mode="register" />);
    await fill();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ mode: 'register', acceptTerms: true });
  });

  it('does not show the checkbox when signing in', () => {
    render(<AuthForm mode="login" />);
    expect(screen.queryByLabelText(/I agree to the/)).not.toBeInTheDocument();
  });

  it('shows and hides the password with the eye button', async () => {
    render(<AuthForm mode="login" />);
    const input = screen.getByLabelText('Password') as HTMLInputElement;
    expect(input.type).toBe('password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input.type).toBe('text');
    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input.type).toBe('password');
  });
});
