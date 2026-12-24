import type { Metadata } from 'next';
import { AuthForm } from '@/components/app/auth-form';

export const metadata: Metadata = { title: 'Create account' };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[] }> }) {
  const { ref } = await searchParams;
  const code = (Array.isArray(ref) ? ref[0] : ref)?.trim().slice(0, 64);
  return <AuthForm mode="register" referralCode={code || undefined} />;
}
