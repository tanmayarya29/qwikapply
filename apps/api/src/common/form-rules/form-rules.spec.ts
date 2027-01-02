import { describe, expect, it } from 'vitest';
import { applyScore, pickApplyTarget } from './click-target';
import { isPlaceholderOption, matchNumberOption, matchOption } from './option-match';
import { cleanQuestionText, notAQuestion, stripOptionDump } from './question-text';
import { onlyPromises, userOnlyKind } from './user-only';

describe('cleanQuestionText', () => {
  it.each([
    ['First Name *', 'First Name'],
    ['4. Why do you want to work here? (required)', 'Why do you want to work here?'],
    ['«r16» Phone', 'Phone'],
    [':r3: City', 'City'],
    ['LocationLoading', 'Location'],
    ['City - optional', 'City'],
    ['Portfolio Single line text', 'Portfolio'],
  ])('%s', (raw, want) => expect(cleanQuestionText(raw)).toBe(want));
  it.each([
    'What notice period is required by your employer?',
    'Describe a decade of downloading and uploading data',
    'Is this role remote: yes or no?',
    '3 years of Python?',
  ])('leaves the wording alone: %s', (q) => expect(cleanQuestionText(q)).toBe(q));
});

describe('notAQuestion', () => {
  it.each([
    ['Leave this field blank', 'trap'],
    ['If you are human, leave this field blank', 'trap'],
    ['Verify you are human', 'human_check'],
    ["I'm not a robot", 'human_check'],
    ['Enter verification code', 'one_time_code'],
    ['Digit 1 of 6', 'one_time_code'],
    ['Step 2 of 5', 'page_control'],
    ['Search jobs', 'page_control'],
    ["Hi, thank you for showing interest. Kindly answer all the recruiter's questions to apply", 'greeting'],
    ['Thank you for showing interest. What is your notice period?', null],
  ])('%s', (label, why) => expect(notAQuestion(label)).toBe(why));
  it('finds a trap by its field name', () => expect(notAQuestion('Website', 'honeypot_field')).toBe('trap'));
  it.each(['Pin code', 'Country code', 'What did you build with search?', 'Describe your testing steps', 'Website'])('keeps %s', (l) => expect(notAQuestion(l)).toBeNull());
});

describe('stripOptionDump', () => {
  it('removes the option list glued to a label', () => {
    expect(stripOptionDump('Phone country codeUnited States+1India+91', ['United States+1', 'India+91'])).toBe('Phone country code');
  });
  it('keeps a question that merely ends in an option', () => {
    expect(stripOptionDump('Is it Yes or No', ['Yes', 'No'])).toBe('Is it Yes or No');
  });
});

describe('matchOption', () => {
  it.each<[string, string[], string | null]>([
    ['India', ['British Indian Ocean Territory (+246)', 'India (+91)', 'Indonesia (+62)'], 'India (+91)'],
    ['+91', ['United States (+1)', 'India (+91)'], 'India (+91)'],
    ['+1', ['India (+91)', 'Canada (+1)', 'United States (+1)'], null],
    ['United States', ['United States Minor Outlying Islands', 'United States (+1)'], 'United States (+1)'],
    ['USA', ['U.S.A.', 'India'], 'U.S.A.'],
    ['Male', ['Female', 'Male (he/him)'], 'Male (he/him)'],
    ['Yes', ['Yes, now', 'Yes, later', 'No'], null],
    ['No', ['No', 'No preference'], 'No'],
    ['Sure', ['Not sure', 'Maybe'], null],
    ['Not willing to relocate', ['Willing to relocate'], null],
    ['5 years', ['0-2 years', '3-5 years', '6+ years'], '3-5 years'],
    ['5', ['3-5', '5-8'], null],
    ['I have 5 dogs', ['3-5 years', '6+ years'], null],
    ['C', ['C++', 'C#'], null],
    ['Select', ['Select...', 'One'], null],
    ['anything', [], null],
  ])('%s in %j', (answer, options, want) => expect(matchOption(answer, options)).toBe(want));
  it('knows placeholder rows', () => {
    for (const p of ['', '--', 'Select...', 'Please select', '- Select an option -']) expect(isPlaceholderOption(p)).toBe(true);
    for (const p of ['None', 'Selected works', 'India']) expect(isPlaceholderOption(p)).toBe(false);
  });
  it('fits numbers into exactly one range', () => {
    expect(matchNumberOption(0, ['Intern / Fresher', '1-3 years'])).toBe('Intern / Fresher');
    expect(matchNumberOption(0, ['Intern / Fresher', 'Less than 3 years'])).toBeNull();
    expect(matchNumberOption(8, ['4-6 Years', 'Above 7+ Years'])).toBe('Above 7+ Years');
    expect(matchNumberOption(30, ['Immediate', '15 days', '30 days'])).toBe('30 days');
    expect(matchNumberOption(4_000_000, ['3,000,000 - 4,000,000 INR', '4,000,000 - 5,000,000 INR'])).toBeNull();
    expect(matchNumberOption(4_000_000, ['3,000,000 - 4,000,000 INR', '4,000,000 - 5,000,000 INR'], { preferUpperOnBoundary: true })).toBe('4,000,000 - 5,000,000 INR');
  });
});

describe('userOnlyKind', () => {
  it.each([
    ['Are you legally authorized to work in the United States?', 'work_eligibility'],
    ['Will you now or in the future require visa sponsorship?', 'work_eligibility'],
    ['Do you have the right to work in the UK?', 'work_eligibility'],
    ['Are you a U.S. citizen?', 'work_eligibility'],
    ['Nationality', 'work_eligibility'],
    ['Gender', 'demographic'],
    ['Veteran status', 'demographic'],
    ['Do you have a disability?', 'demographic'],
    ['Date of birth', 'demographic'],
    ['What are your pronouns?', 'demographic'],
    ['Have you ever been convicted of a felony?', 'legal'],
    ['Are you subject to a non-compete agreement?', 'legal'],
    ['Are you at least 18 years of age?', 'legal'],
    ['Type your full name to agree', 'signature'],
    ['Electronic signature', 'signature'],
    ['I have read the Privacy Notice', 'terms'],
    ['Do you consent to the processing of your data?', 'terms'],
    ['', 'work_eligibility', 'visaSponsorship'],
  ])('%s', (label, kind, key?: string) => expect(userOnlyKind(label, key)).toBe(kind));
  it.each([
    'Are you willing to relocate?', 'What is your notice period?', 'Expected salary', 'Current city', 'Why is this the right place for you?',
    'Describe a race condition you fixed', 'How many years of Python experience do you have?', 'Have you worked for Acme before?', 'Preferred language', 'Tell us about your experience at work',
  ])('leaves %s to the normal rules', (l) => expect(userOnlyKind(l)).toBeNull());
});

describe('apply buttons', () => {
  const b = (text: string, i = 0) => ({ text, selector: `#b${i}` });
  it('prefers starting by hand, then a plain Apply', () => {
    expect(pickApplyTarget([b('Autofill with resume', 1), b('Apply now', 2), b('Apply Manually', 3)])?.selector).toBe('#b3');
    expect(pickApplyTarget([b('Save', 1), b('Share', 2), b('Apply', 3)])?.selector).toBe('#b3');
  });
  it('accepts a repeated button but not two different equals', () => {
    expect(pickApplyTarget([b('Apply', 1), b('Apply', 2)])?.selector).toBe('#b1');
    expect(pickApplyTarget([b('Apply for this job', 1), b('Apply for this role', 2)])).toBeNull();
    expect(pickApplyTarget([])).toBeNull();
  });
  it.each(['Apply with LinkedIn', 'Sign in to apply', 'Join now', 'Save job', 'Apply filters', '…', 'Submit application'])('never picks %s', (t) => expect(applyScore(t)).toBe(0));
});

describe('promises and office days', () => {
  it.each([
    [['I understand and agree to the terms of the Agreement to Arbitrate set forth above.']],
    [['Acknowledge/Confirm']],
    [['Select...', 'I Agree']],
    [['I consent to the recording', 'I do not consent']],
  ])('leaves %j to the user whatever the label says', (options) => expect(onlyPromises(options, 'Please review the linked document')).toBe(true));
  it('does not mistake ordinary choices for promises', () => {
    expect(onlyPromises(['Yes', 'No'], 'Do you like Go?')).toBe(false);
    expect(onlyPromises(undefined, 'Name')).toBe(false);
  });
  it.each([
    'Agreement to Arbitrate',
    'Processing of Personal Data',
    'AI Policy for Application',
    'Your authorization to work in the country where you live.',
    'Do you currently work for a U.S. government entity?',
    'Are you located in one of the following: Belarus, Cuba, Iran, North Korea (DPRK) or Syria?',
    'Do you actively hold a clearance?',
    'We ask that you do not use AI tools during live interviews. Do you understand and agree?',
    'Please refrain from using any AI tools during your interview.',
    'Please confirm that the information provided is true and complete.',
    'Can Metaview transcribe all your interviews?',
    'By selecting Yes, I am consenting to the use of AI for evaluating my candidacy.',
  ])('only the user: %s', (q) => expect(userOnlyKind(q)).not.toBeNull());
  it('office days can be answered in the app, also when they are phrased as an acknowledgement', () => {
    expect(userOnlyKind('I acknowledge this role follows a hybrid schedule with in-office work on Monday and Tuesday.')).toBeNull();
    expect(userOnlyKind('I consent to the privacy policy for work in the office.')).toBe('terms');
  });
});
