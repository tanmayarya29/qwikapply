import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy Policy' };

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <p>This is a plain-language draft of how QwikApply handles your information.</p>
      <h2>What we store</h2>
      <ul>
        <li>Your account details, such as your name and email address.</li>
        <li>Your resumes and the profile details and answers you give us for application forms.</li>
        <li>
          If you use Government jobs: the documents and form details you save there, encrypted and never sent to AI services. Your birth date, category and disability are
          saved only if you turn that on, and wiped when you turn it off.
        </li>
        <li>A record of the jobs we found and the applications we sent for you.</li>
      </ul>
      <h2>How we use it</h2>
      <ul>
        <li>
          To find jobs and submit applications on your behalf, only within the autopilot settings you choose.
        </li>
        <li>
          To fill in forms in your own browser when you use the extension. It acts in your own browser session, on the
          page you ask it to fill. Nothing is sent until you press Submit or tell us to submit that application.
        </li>
        <li>
          To sign in to job sites and create accounts there, if you turn that on. Your site passwords are encrypted in
          your browser and never reach us. We record which site it was, when, and whether it worked.
        </li>
        <li>
          Parts of your resume and the job description may be sent to AI services so we can match jobs and write answers.
        </li>
      </ul>
      <h2>Your choices</h2>
      <ul>
        <li>You can edit or remove your resumes and answers at any time.</li>
        <li>You can disconnect the browser extension from Settings.</li>
        <li>You can export or delete your data from Settings.</li>
      </ul>
    </>
  );
}
