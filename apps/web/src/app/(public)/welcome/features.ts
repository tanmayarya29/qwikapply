import { Briefcase, FileText, Image as Picture, Landmark, ListChecks, Mail, MessageCircle, Puzzle, Repeat, Search, Send, ShieldCheck, Sparkles, TimerOff, Users } from 'lucide-react';

/** What makes applying tiring, and what the app does about each. */
export const PAINS = [
  { icon: Repeat, pain: 'The same form, every single time', today: 'Name, work history, links, notice period, expected pay. Typed again for each company.', fix: 'Filled from your resume and saved answers. A new question is asked once.' },
  { icon: Picture, pain: 'Photo, signature and documents in the right size', today: 'Each government form wants its own pixels and kilobytes, with certificates ready to attach.', fix: 'Prepare them once in the sizes the forms ask for, and they stay ready.' },
  { icon: Search, pain: 'Checking site after site', today: 'Career pages, job alert emails, official notices, and posts that have already closed.', fix: 'New openings land in one list, matched to you. Closed jobs drop off.' },
  { icon: TimerOff, pain: 'Stuck halfway through', today: 'A code, a CAPTCHA or one odd question, and the application sits unfinished.', fix: 'It reaches you on Telegram. Answer from your phone.' },
  { icon: ListChecks, pain: 'Losing track', today: 'Which companies, what you told them, and what happened next.', fix: 'Every application with its status, timeline and screenshots.' },
  { icon: Users, pain: 'No one to refer you', today: 'Cold applications go unanswered, and follow-ups get forgotten.', fix: 'See who you know there, with referral messages and follow-ups drafted.' },
];

export const SETUP = [
  { title: 'Run it on your computer', text: 'Docker and the download, or Node.js and one script. Add your own AI key; Google Gemini has a free tier.' },
  { title: 'Upload your resume', text: 'Your details, history and skills are read from it. You check them.' },
  { title: 'Answer what every form asks', text: 'Pay, notice period, location and the rest, saved once.' },
  { title: 'Add your photo and documents', text: 'For government forms: photo, signature and certificates.' },
  { title: 'Connect what you want', text: 'Gmail, Telegram and the Chrome extension. Each one is optional.' },
  { title: 'Set your rules', text: 'Roles, places, a daily limit, and how much you approve yourself.' },
];

export const THEN = [
  'Looks for new openings',
  'Scores each one against your resume',
  'Tailors the resume, if you turn that on',
  'Fills the form, then applies or waits for your approval',
  'Asks you only what is new',
  'Keeps every status and follow-up in one place',
];

export const TOP = [
  { icon: Send, title: 'Auto apply to company jobs', text: 'Fills and submits applications on Greenhouse, Lever, Ashby and Workable, after you approve or within the daily limit you set.' },
  { icon: Landmark, title: 'Government job forms', text: 'Open posts from official sites in India, with last dates. The extension fills one form after another from your saved details. You press Next and Submit.' },
  { icon: MessageCircle, title: 'Telegram', text: 'New questions, one-time codes and CAPTCHA pictures come to your phone, with a daily summary.' },
  { icon: Mail, title: 'Gmail', text: 'Reads application security codes and job alerts, and can send follow-ups from your own address.' },
  { icon: FileText, title: 'A resume for each job', text: 'A match score with its reason, an ATS score, and wording adjusted to the role without making things up.' },
  { icon: Puzzle, title: 'Chrome extension', text: 'Fills the application open in your own browser, LinkedIn Easy Apply included.' },
];

export const ALL = [
  {
    icon: Search,
    title: 'Finding jobs',
    items: [
      'Company career pages on Greenhouse, Lever, Ashby, Workable and SmartRecruiters',
      'Public job boards: Himalayas, Jobicy, Remote OK, We Work Remotely and Sweden’s JobTech. On your own computer also Remotive and Arbeitnow',
      'Career pages on Recruitee and Personio',
      'Job alert emails from LinkedIn, Indeed, Instahyre, Naukri and Foundit',
      'Follow companies and watch their career pages',
      'Filters for role, place, years of experience, graduation year and words to avoid',
      'Visa sponsorship, from the job post and official UK, Canada, US and Dutch lists',
      'LinkedIn posts about open roles',
    ],
  },
  {
    icon: Send,
    title: 'Applying',
    items: [
      'Approve each one, send above a match score, or send everything that passes your filters',
      'Daily limit, active hours and a pause button',
      'Test mode shows what would be sent and submits nothing',
      'Apply to many jobs at once',
      'Extension fills any application page you open; it submits on the four sites above only when you say so',
      'LinkedIn Easy Apply in your browser, with an optional mode that submits by itself',
      'Instahyre, Naukri and Foundit: experimental, switched on from the terminal',
    ],
    note: 'LinkedIn, Instahyre and Naukri ban automation and may restrict your account. All of these are off until you turn them on.',
  },
  {
    icon: FileText,
    title: 'Profile and documents',
    items: [
      'Several resumes, with a tailored copy for each job',
      'Standard answers saved encrypted and never sent to an AI service',
      'Each new answer remembered for next time',
      'Photo and signature resizer for UPSC and IBPS',
      'A check of your job-site profile against the jobs you want',
    ],
  },
  {
    icon: Landmark,
    title: 'Government jobs in India',
    items: [
      'UPSC, SSC, IBPS, ISRO, BARC, BHEL, UPPSC and some Railway recruitment cells',
      'Last dates, age limit check and a reminder before a saved post closes',
      'Check whether a notice link is on an official site',
      'Have a UPSC notice read for you',
      'Your photo, signature and certificates attached to forms',
      'A queue that opens each official form and fills it',
    ],
  },
  {
    icon: MessageCircle,
    title: 'Telegram, Gmail and alerts',
    items: [
      'Answer questions by tapping a button or replying',
      'One-time codes and CAPTCHA pictures sent to you to answer',
      'Alerts on Telegram, email and browser, with quiet hours',
      'Gmail: security codes, confirmations and job alerts',
      'Follow-ups and referral emails from your Gmail, off until you turn them on',
    ],
  },
  {
    icon: Users,
    title: 'Referrals and follow-up',
    items: [
      'Who you know at a company, from your LinkedIn connections file',
      'Referral messages drafted each morning, for you to send',
      'Follow-up drafts and interview preparation questions',
    ],
  },
  {
    icon: Briefcase,
    title: 'Tracking',
    items: [
      'Status, timeline and screenshots for each application',
      'Insights by source, resume and platform',
      'Download or delete all your data',
    ],
  },
  {
    icon: Sparkles,
    title: 'AI and control',
    items: [
      'Use Gemini, Claude, OpenAI or Amazon Bedrock',
      'Choose which model does what, and what takes over when one runs out',
      'Pause any agent, with a live activity log',
      'Self-hosted and open source under AGPL-3.0',
    ],
  },
];

/** Said plainly, so nobody expects more than the code does. */
export const YOURS = [
  { icon: ShieldCheck, title: 'CAPTCHAs and codes', text: 'You solve every human check. Codes sent to your phone are yours to type or send on Telegram.' },
  { icon: Landmark, title: 'Government forms', text: 'Signing in, Next, declarations, fees and the final Submit are always yours.' },
  { icon: FileText, title: 'Terms and signatures', text: 'They come to you, unless you switch on a setting such as “Answer, agree and sign for me”. These are off to start with.' },
  { icon: TimerOff, title: 'Not ready yet', text: 'Saved job-site logins and account creation run on test pages only. Workday’s multi-page forms are not supported.' },
];
