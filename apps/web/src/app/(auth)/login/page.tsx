import type { Metadata } from 'next';
import { AuthForm } from '@/components/app/auth-form';
import { signupsOpen } from '@/lib/site';

export const metadata: Metadata = { title: 'Sign in' };
export default function LoginPage() {
  return <AuthForm mode="login" signups={signupsOpen()} />;
}
