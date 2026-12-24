'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';

const linkClass = 'font-medium text-primary underline';
const Problem = ({ children }: { children: React.ReactNode }) => (
  <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">{children}</p>
);

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [invalid, setInvalid] = useState(false);
  const ask = useMutation({ mutationFn: () => api.password.forgot(email.trim()) });
  return (
    <Card className="p-6">
      <h1 className="mb-4 text-xl font-semibold">Forgot your password?</h1>
      {ask.data ? (
        <p role="status" className="text-sm">
          {ask.data.emailAvailable
            ? 'If there’s an account for that address, a link to choose a new password is on its way. It works for 30 minutes.'
            : 'This copy of QwikApply can’t send email yet, so no link was sent. The person who runs it can set a new password for you.'}
        </p>
      ) : (
        <form
          method="post"
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const ok = /^\S+@\S+\.\S+$/.test(email.trim());
            setInvalid(!ok);
            if (ok) ask.mutate();
          }}
        >
          <p className="text-sm text-muted-foreground">We’ll email you a link to choose a new one.</p>
          <Field label="Email" htmlFor="email" error={invalid ? 'Enter a valid email address' : undefined}>
            <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={invalid} />
          </Field>
          {ask.isError && <Problem>{errorMessage(ask.error)}</Problem>}
          <Button type="submit" className="w-full" loading={ask.isPending}>Send link</Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm"><Link href="/login" className={linkClass}>Back to sign in</Link></p>
    </Card>
  );
}

export function ResetPasswordForm() {
  // null until the address has been read; the token sits after the # so it never reaches a server log.
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [short, setShort] = useState(false);
  const save = useMutation({
    mutationFn: async () => {
      await api.password.reset(token ?? '', password);
      // This browser may still hold the session that just ended.
      await fetch('/api/session', { method: 'DELETE' }).catch(() => undefined);
    },
  });
  useEffect(() => {
    const found = window.location.hash.slice(1);
    // The address is cleared below, so a second run finds nothing and must keep what the first one read.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken((t) => found || t || '');
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  return (
    <Card className="p-6">
      <h1 className="mb-4 text-xl font-semibold">Choose a new password</h1>
      {save.isSuccess ? (
        <p role="status" className="text-sm">Your new password is saved, and you’re signed out on every device. <Link href="/login" className={linkClass}>Sign in</Link></p>
      ) : token === '' ? (
        <p className="text-sm">This link is incomplete. <Link href="/forgot-password" className={linkClass}>Ask for a new one</Link></p>
      ) : (
        <form
          method="post"
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setShort(password.length < 8);
            if (password.length >= 8) save.mutate();
          }}
        >
          <Field label="New password" htmlFor="password" hint="At least 8 characters" error={short ? 'Use at least 8 characters' : undefined}>
            <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={short} />
          </Field>
          {save.isError && <Problem>{errorMessage(save.error)} <Link href="/forgot-password" className="underline">Get a new link</Link></Problem>}
          <Button type="submit" className="w-full" loading={save.isPending} disabled={token === null}>Save password</Button>
        </form>
      )}
    </Card>
  );
}
