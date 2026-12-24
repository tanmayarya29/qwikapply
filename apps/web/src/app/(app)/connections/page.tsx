'use client';
import { PageHeader } from '@/components/ui/card';
import { LinkedInConnection } from '@/components/app/linkedin-connection';
import { AiKeysSection, ExtensionSection } from '@/components/app/optional-sections';
import { GmailSection, TelegramSection } from '@/components/app/settings-sections';

export default function ConnectionsPage() {
  return (
    <>
      <PageHeader title="Connections" description="Connect your accounts, and check that each one works." />
      <div className="space-y-10">
        <LinkedInConnection />
        <GmailSection />
        <ExtensionSection />
        <TelegramSection />
        <AiKeysSection />
      </div>
    </>
  );
}
