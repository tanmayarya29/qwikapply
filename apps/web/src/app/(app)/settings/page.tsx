'use client';
import Link from 'next/link';
import { PageHeader } from '@/components/ui/card';
import { AutopilotForm } from '@/components/app/autopilot-form';
import { AutomationControls } from '@/components/app/automation-controls';
import { EasyApplySettings } from '@/components/app/easy-apply-section';
import { FollowCompanies } from '@/components/app/follow-companies';
import { JobPreferencesForm } from '@/components/app/job-preferences-form';
import { NotificationSettingsSection } from '@/components/app/settings-sections';
import { InstallSection } from '@/components/app/pwa';
import { RecruiterEmailSettingsCard } from '@/components/app/recruiter-email-settings';
import { SiteAccountsSettings } from '@/components/app/site-accounts-section';
import { ReferralsSection } from '@/components/app/referrals-section';
import { AccountSection, BillingSection, Section } from '@/components/app/optional-sections';

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-10">
        <Section title="What you’re looking for" description="We use this to pick jobs for you. Saving looks for new matches right away.">
          <JobPreferencesForm />
        </Section>
        <Section id="autopilot" title="Autopilot" description="How much we do for you, and when.">
          <AutopilotForm />
        </Section>
        <Section id="automation" title="Company job sites" description="Greenhouse, Lever, Ashby and Workable applications.">
          <AutomationControls />
        </Section>
        <Section id="easy-apply" title="LinkedIn Easy Apply" description="Off until you turn it on.">
          <EasyApplySettings />
        </Section>
        <Section id="site-accounts" title="Job site accounts" description="Off until you turn it on.">
          <SiteAccountsSettings />
        </Section>
        <Section title="Companies you follow" description="We watch these for new roles.">
          <FollowCompanies />
          <p className="mt-3 text-sm"><Link href="/companies" className="text-primary underline">See open roles and check companies now</Link></p>
        </Section>
        <Section id="email" title="Connected accounts" description="LinkedIn, Gmail, Telegram, the browser extension and your AI key.">
          <p id="extension" className="text-sm"><Link href="/connections" className="text-primary underline">Connect them and check that they work</Link></p>
        </Section>
        <Section id="recruiter-emails" title="Emails to recruiters" description="Off until you turn it on.">
          <RecruiterEmailSettingsCard />
        </Section>
        <NotificationSettingsSection />
        <BillingSection />
        <ReferralsSection />
        <InstallSection />
        <AccountSection />
      </div>
    </>
  );
}
