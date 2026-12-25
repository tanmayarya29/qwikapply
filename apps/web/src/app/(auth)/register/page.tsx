import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthForm } from '@/components/app/auth-form';
import { Card } from '@/components/ui/card';
import { signupsOpen } from '@/lib/site';

export const metadata: Metadata = { title: 'Create account' };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[]; invited?: string }> }) {
  const { ref, invited } = await searchParams;
  if (!signupsOpen() && !invited) {
    return (
      <Card className="space-y-3 p-6">
        <h1 className="text-xl font-semibold">Sign-up isn’t open yet</h1>
        <p>QwikApply is in a private test. New accounts will open here once it’s ready.</p>
        <p>You can already use the <Link href="/photo-signature-resizer" className="font-medium text-primary underline">photo and signature resizer</Link> without an account.</p>
        <p className="text-sm text-muted-foreground">Taking part in the test? <Link href="/register?invited=1" className="font-medium text-primary underline">Create your account</Link></p>
      </Card>
    );
  }
  const code = (Array.isArray(ref) ? ref[0] : ref)?.trim().slice(0, 64);
  return <AuthForm mode="register" referralCode={code || undefined} />;
}
