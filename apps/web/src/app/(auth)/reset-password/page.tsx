import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/app/password-reset';

export const metadata: Metadata = { title: 'Choose a new password', referrer: 'no-referrer', robots: { index: false } };
export default function ResetPasswordPage() {
  return <ResetPasswordForm />;
}
