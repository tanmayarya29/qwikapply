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
        <li>If you choose to save them: your answers about work permits, legal facts, and personal questions such as gender or disability. They are encrypted, filled only into forms for jobs you apply to, and never sent to AI services. You can wipe them at any time.</li>
        <li>
          If you upload it, the list of people in your LinkedIn connections file: name, company, position, profile link and
          the date you connected. We don’t keep the email addresses in that file. You can delete the list at any time.
        </li>
        <li>
          If you use Government jobs: the documents and form details you save there, encrypted and never sent to AI services. Your birth date, category and disability are
          saved only if you turn that on, and wiped when you turn it off.
        </li>
        <li>If you turn it on: the text of your own profile on a job site such as LinkedIn, read by the extension in your browser once a week to check it against your resume. Turning it off deletes it.</li>
        <li>A record of the jobs we found and the applications we sent for you.</li>
      </ul>
      <h2>How we use it</h2>
      <ul>
        <li>
          To find jobs and submit applications on your behalf, only within the autopilot settings you choose.
        </li>
        <li>
          To fill in forms in your own browser when you use the extension. It acts in your own browser session, on the
          page you ask it to fill. Nothing is sent until you press Submit or tell us to submit that application, unless you
          turn on a setting that applies by itself. It then opens job pages in a tab of its own and presses Submit.
        </li>
        <li>
          To sign in to job sites and create accounts there, if you turn that on. Your site passwords are encrypted in
          your browser and never reach us. We record which site it was, when, and whether it worked. If the site emails
          you a code and your Gmail is connected, we look for that site’s email and enter the code there.
        </li>
        <li>
          If your Gmail is connected, to read job alerts and what employers answer to your applications. We look for emails
          about applying and interviews to update the stage of your application. Their text isn’t stored or sent to AI services.
        </li>
        <li>
          Parts of your resume and the job description may be sent to AI services so we can match jobs and write answers.
        </li>
      </ul>
      <h2>Emails and LinkedIn</h2>
      <ul>
        <li>If you turn it on, we send referral emails and follow-ups from your own Gmail account, with your resume attached.</li>
        <li>We use your LinkedIn list to show you who you know at a company. The extension writes to people on LinkedIn only if you turn that on, in your own browser.</li>
      </ul>
      <h2>Your choices</h2>
      <ul>
        <li>You can edit or remove your resumes and answers at any time.</li>
        <li>You can disconnect the browser extension and other accounts from Connections.</li>
        <li>You can export or delete your data from Settings.</li>
      </ul>
    </>
  );
}
