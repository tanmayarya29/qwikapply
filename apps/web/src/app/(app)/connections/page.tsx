'use client';
import { PageHeader } from '@/components/ui/card';
import { LinkedInConnection } from '@/components/app/linkedin-connection';
import { AiKeysSection, ExtensionSection, Section } from '@/components/app/optional-sections';
import { SiteAccountsSettings } from '@/components/app/site-accounts-section';
import { GmailSection, TelegramSection } from '@/components/app/settings-sections';

export default function ConnectionsPage() {
  return (
    <>
      <PageHeader title="Connections" description="Connect your accounts, and check that each one works." />
      <div className="space-y-10">
        <LinkedInConnection />
        <GmailSection />
        <ExtensionSection />
        <Section id="site-accounts" title="Job site accounts" description="Off until you turn it on.">
          <SiteAccountsSettings />
        </Section>
        <TelegramSection />
        <AiKeysSection />
      </div>
    </>
  );
}
