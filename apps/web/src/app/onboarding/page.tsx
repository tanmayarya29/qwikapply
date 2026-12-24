import type { Metadata } from 'next';
import { Wizard } from '@/components/app/onboarding-wizard';

export const metadata: Metadata = { title: 'Get set up' };
export default function OnboardingPage() {
  return <Wizard />;
}
