import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Terms' };

export default function TermsPage() {
  return (
    <>
      <h1>Terms of Use</h1>
      <p>These terms explain how you can use QwikApply. They are a plain-language draft and may change.</p>
      <h2>What QwikApply does</h2>
      <ul>
        <li>
          QwikApply finds jobs at companies you follow and submits applications on your behalf, only within the autopilot
          settings you choose (for example your daily limit, minimum match score and active hours). You can pause it at any time.
        </li>
        <li>It stores your resumes, profile details and answers so it can fill in application forms for you.</li>
        <li>
          The browser extension works inside your own browser session. It fills forms using your profile. By default you check
          each application, and it is sent only when you press Submit or tell the extension to submit that one. If you turn
          on a setting that applies by itself, it sends applications without that check.
        </li>
      </ul>
      <h2>Your responsibilities</h2>
      <ul>
        <li>Keep the information in your profile accurate and honest.</li>
        <li>Review the settings you choose. You are responsible for the applications sent under them.</li>
        <li>Do not use QwikApply to break the rules of a job site or the law.</li>
      </ul>
      <h2>No guarantees</h2>
      <p>We cannot promise interviews or job offers, or that every application will go through.</p>
      <h2>Ending your account</h2>
      <p>You can delete your account from Settings. We may suspend accounts that misuse the service.</p>
    </>
  );
}
