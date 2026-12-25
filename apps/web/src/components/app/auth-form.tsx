'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});
const registerSchema = z.object({
  name: z.string().min(1, 'Tell us your name').max(200),
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(8, 'Use at least 8 characters'),
  referralCode: z.string().max(64).optional(),
  acceptTerms: z.literal(true, { error: 'Please agree to the Terms and Privacy Policy to continue' }),
});

export function AuthForm({ mode, referralCode, signups = true }: { mode: 'login' | 'register'; referralCode?: string; signups?: boolean }) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const schema = mode === 'login' ? loginSchema : registerSchema;
  type Values = { name?: string; email: string; password: string; referralCode?: string; acceptTerms?: boolean };
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) as never, defaultValues: { referralCode: referralCode ?? '', acceptTerms: false } });

  async function onSubmit(values: Values) {
    setServerError(null);
    const res = await fetch('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode,
        ...values,
        ...(mode === 'register' && values.referralCode ? {} : { referralCode: undefined }),
        ...(mode === 'register' ? { acceptTerms: true } : { acceptTerms: undefined }),
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setServerError(data.message || 'Something went wrong. Please try again.');
      return;
    }
    const next = new URLSearchParams(window.location.search).get('next');
    window.location.assign(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
  }

  return (
    <Card className="p-6">
      <h1 className="mb-4 text-xl font-semibold">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
      <form method="post" onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {mode === 'register' && <input type="hidden" {...register('referralCode')} />}
        {mode === 'register' && (
          <Field label="Your name" htmlFor="name" error={errors.name?.message}>
            <Input id="name" autoComplete="name" aria-invalid={!!errors.name} {...register('name')} />
          </Field>
        )}
        <Field label="Email" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message} hint={mode === 'register' ? 'At least 8 characters' : undefined}>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              aria-invalid={!!errors.password}
              aria-describedby={
                [mode === 'register' ? 'password-hint' : null, errors.password ? 'password-error' : null].filter(Boolean).join(' ') ||
                undefined
              }
              className="pr-11"
              {...register('password')}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              aria-controls="password"
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
        </Field>
        {mode === 'register' && (
          <div className="space-y-1.5">
            <div className="flex items-start gap-3">
              <input
                id="acceptTerms"
                type="checkbox"
                className="mt-0.5 size-5 shrink-0 accent-primary"
                aria-invalid={!!errors.acceptTerms}
                aria-describedby={errors.acceptTerms ? 'acceptTerms-error' : undefined}
                {...register('acceptTerms')}
              />
              <label htmlFor="acceptTerms" className="text-sm">
                I agree to the{' '}
                <Link href="/terms" target="_blank" className="font-medium text-primary underline">
                  Terms
                </Link>{' '}
                and{' '}
                <Link href="/privacy" target="_blank" className="font-medium text-primary underline">
                  Privacy Policy
                </Link>
              </label>
            </div>
            {errors.acceptTerms && (
              <p id="acceptTerms-error" role="alert" className="text-xs text-danger">
                {errors.acceptTerms.message}
              </p>
            )}
          </div>
        )}
        {mode === 'login' && (
          <p className="text-right text-sm"><Link href="/forgot-password" className="font-medium text-primary underline">Forgot your password?</Link></p>
        )}
        {serverError && (
          <p id="form-error" role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}
        <Button type="submit" className="w-full" loading={isSubmitting}>
          {mode === 'login' ? 'Sign in' : 'Create account'}
        </Button>
      </form>
      {(mode === 'register' || signups) && <p className="mt-4 text-center text-sm text-muted-foreground">
        {mode === 'login' ? (
          <>
            New here?{' '}
            <Link href="/register" className="font-medium text-primary underline">
              Create an account
            </Link>
          </>
        ) : (
          <>
            Already have an account?{' '}
            <Link href="/login" className="font-medium text-primary underline">
              Sign in
            </Link>
          </>
        )}
      </p>}
    </Card>
  );
}
