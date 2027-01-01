import { describe, expect, it } from 'vitest';
import { answerPersonal, canSettle, clashesWithSaved, mayUse, personalIdentity, withLearned, type PersonalContext, type PersonalField, type SavedPersonal } from './personal-answers';

const ALL = { eligibility: true, legal: true, traits: true, privacyNotices: true, surveyConsent: true, jobContact: true, noAiInterviews: true, truthful: true, askTerms: false, handsFree: false };
const saved: SavedPersonal = {
  work: { india: { authorized: true, sponsorship: false }, germany: { authorized: false, sponsorship: true } },
  elsewhere: { authorized: false, sponsorship: true },
  facts: { over18: true, restrictedCountry: false, boundByAgreement: false, publicOfficial: false, recording: true },
  traits: { gender: 'woman', race: 'south asian', hispanic: 'no', veteran: 'no', disability: 'decline' },
};
const q = (label: string, options: string[] = ['Yes', 'No'], over: Partial<PersonalField> = {}): PersonalField => ({
  key: 'question_1', label, options: options.length ? options : undefined, fieldType: options.length ? 'select' : 'text', required: true, ...over,
});
const ctx = (over: Partial<PersonalContext> = {}): PersonalContext => ({ saved, use: ALL, jobLocation: 'Bengaluru, India', homeCountry: 'India', ...over });
const ask = (f: PersonalField, over: Partial<PersonalContext> = {}) => answerPersonal(f, ctx(over));
const abroad = { jobLocation: 'Dublin, Ireland' };

describe('work permit and sponsorship', () => {
  it.each([
    ['Will you now or in the future require employment sponsorship?', 'No', 'Yes'],
    ["Will you require Elastic's sponsorship to continue or extend your work authorization status?", 'No', 'Yes'],
    ['Are you authorized to work in the location(s) you selected?', 'Yes', 'No'],
    ['Will you require Stripe to sponsor you for a work permit now or in the future?', 'No', 'Yes'],
    ['Are you authorized to work in the country for which you applied?', 'Yes', 'No'],
    ['Are you legally authorized to work without sponsorship?', 'Yes', 'No'],
  ])('%s', (label, home, away) => {
    expect(ask(q(label))).toBe(home);
    expect(ask(q(label), abroad)).toBe(away);
  });

  // Asked the other way round, these were once answered with "am I allowed to work?".
  it.each([
    'Do you require a work permit, visa or additional right to work support for the country where you are applying to work?',
    'Will you now or in the future require a work permit, visa or additional right to work support for the country where you are applying to work?',
    'Do you require a visa to legally work in this country?',
    'Do you need work authorization for this role?',
  ])('needing a permit is not having one: %s', (label) => {
    expect(ask(q(label))).toBe('No');
    expect(ask(q(label), abroad)).toBe('Yes');
  });

  it('asks when "right to work" is part of some other question', () => {
    expect(ask(q('Do you have any restrictions on your right to work?'))).toBeNull();
    expect(ask(q('Have you applied for the right to work here?'))).toBeNull();
    expect(ask(q('Please share your right to work', []))).toBeNull();
    expect(ask(q('Do you need help with your right to work?'), { saved: { work: { india: { authorized: true, sponsorship: true } } } })).toBeNull();
  });

  it('reads the whole option, not only its yes or no', () => {
    const options = ['No, I can work for any employer in the offer location without sponsorship', 'Yes, I require sponsorship for work authorization in the offer location'];
    for (const label of ['Are you currently authorized to work for any employer in the country outlined for this role?', 'Will you now or in the future require sponsorship for work authorization?']) {
      expect(ask(q(label, options), abroad)).toBe(options[1]);
      expect(ask(q(label, options))).toBe(options[0]);
    }
  });

  it.each([
    ['I need sponsorship', 'I do not need a sponsor'],
    ['Yes, I will require sponsorship', 'No, I will not require any sponsorship'],
    ['I require employer sponsorship', 'I do not require employer sponsorship'],
    ['I need visa sponsorship', 'I don’t need any visa sponsorship'],
    ['I require sponsorship to work here', 'I do not now or currently require any visa sponsorship'],
    ['I require sponsorship to work here', 'I can work here with no need for sponsorship'],
    ['I am not eligible to work here without visa sponsorship', 'I am eligible to work here without needing any sponsorship'],
  ])('tells "%s" from "%s"', (needs, free) => {
    const f = q('Are you authorized to work in this country without sponsorship?', [`Yes, ${free}`, `No, ${needs}`]);
    expect(ask(f)).toBe(f.options![0]);
    expect(ask(f, abroad)).toBe(f.options![1]);
    const text = q('Will you require sponsorship?', []);
    expect([clashesWithSaved(text, free, ctx()), clashesWithSaved(text, needs, ctx())]).toEqual([false, true]);
    expect([clashesWithSaved(text, free, ctx(abroad)), clashesWithSaved(text, needs, ctx(abroad))]).toEqual([true, false]);
  });

  it('picks the sentence that says the same as the saved answer', () => {
    const status = q('Work Authorization', ['I am authorized to work for any employer in this country.', "I require Example's sponsorship to work here (e.g. H-1B)", 'My status is unknown.']);
    expect(ask(status)).toBe(status.options![0]);
    expect(ask(status, abroad)).toBe(status.options![1]);
    const reasons = q('Your authorization to work in the country', ['I am authorized to work due to my nationality', 'I am authorized to work on a valid work permit and need no sponsorship', 'My valid work permit needs to be sponsored by the company']);
    expect(ask(reasons)).toBeNull();
    expect(ask(reasons, abroad)).toBeNull();
  });

  it('needs sponsorship now, not later, where the user may not work yet', () => {
    const f = q('Will you now or in the future require sponsorship?', ['Yes, I will require sponsorship now to work here.', 'Yes, I will require sponsorship in the future to work here.', 'No, I do not and will not require sponsorship.']);
    expect(ask(f)).toBe(f.options![2]);
    expect(ask(f, abroad)).toBe(f.options![0]);
    expect(ask(f, { ...abroad, saved: { elsewhere: { authorized: true, sponsorship: true } } })).toBeNull();
  });

  it('takes the plain yes when another yes comes with a condition', () => {
    const f = q('Do you have the legal right to work in the country this role is based?', ['Yes', 'No, I require sponsorship', 'Yes, but I will require sponsorship in the future']);
    expect(ask(f)).toBe('Yes');
    expect(ask(f, abroad)).toBe('No, I require sponsorship');
  });

  it('reads a misspelled "sponsorship"', () => {
    const label = 'Do you, now or in the future, require sponorship to work in the country you currently reside in?';
    expect(ask(q(label))).toBe('No');
    expect(ask(q(label), { saved: {} })).toBeNull();
  });

  it('understands "if hired" and "without company support"', () => {
    expect(ask(q('If hired, will you require immigration sponsorship?'))).toBe('No');
    expect(ask(q('Are you legally authorized to work in that country without company support?'))).toBe('Yes');
    expect(ask(q('Are you legally authorized to work in that country without company support?'), abroad)).toBe('No');
  });

  it('is not put off by examples in brackets', () => {
    expect(ask(q('Are you authorized to work in the country of this job (e.g. you are a citizen, you have a visa)?'))).toBe('Yes');
  });

  it('uses the country the job sync found when the location names none', () => {
    const f = q('Are you authorized to work in the country of this job?');
    expect(ask(f, { jobLocation: 'Chicago', jobCountries: ['united states'] })).toBe('No');
    expect(ask(f, { jobLocation: 'Remote', jobCountries: ['united states', 'india'] })).toBeNull();
    // The same answer holds in every country the job is in.
    expect(ask(f, { jobLocation: 'Remote', jobCountries: ['united states', 'canada'] })).toBe('No');
    // Open to the whole world: done from home, where no sponsor is needed.
    const worldwide = { jobLocation: 'Remote, Global', jobCountries: ['worldwide'] };
    expect(ask(f, worldwide)).toBe('Yes');
    expect(ask(q('Will you require sponsorship?'), worldwide)).toBe('No');
    expect(ask(f, { ...worldwide, homeCountry: null })).toBeNull();
  });

  it('uses the country the question names, not the job’s', () => {
    expect(ask(q('Are you legally authorized to work in Germany?'))).toBe('No');
    expect(ask(q('Are you legally authorized to work in the United States?'))).toBe('No');
    expect(ask(q('Are you legally authorized to work in India?'), abroad)).toBe('Yes');
    expect(ask(q('Will you require sponsorship for a visa to remain in your current location?', ['No', 'H-1B', 'Other']), abroad)).toBe('No');
  });

  it('asks when the country is unclear or the user has not answered for it', () => {
    expect(ask(q('Are you authorized to work in the EU?'))).toBeNull();
    expect(ask(q('Are you authorized to work in Ruritania?'))).toBeNull();
    expect(ask(q('Are you authorized to work in the US or Canada?'))).toBeNull();
    expect(ask(q('Are you authorized to work in the job location?'), { jobLocation: 'Remote' })).toBeNull();
    expect(ask(q('Are you authorized to work in the job location?'), { jobLocation: 'London or Bengaluru, India' })).toBeNull();
    expect(ask(q('Are you authorized to work in Spain?'), { saved: { work: saved.work } })).toBeNull();
  });

  it('asks when the question wants more than a yes or no, or asks two things', () => {
    expect(ask(q('If yes, what type of visa sponsorship do you require?', []))).toBeNull();
    expect(ask(q('Are you authorized to work here, and will you require sponsorship?'))).toBeNull();
    expect(ask(q('What is your citizenship?', []))).toBeNull();
    expect(ask(q('I am not authorized to work in India', ['Yes', 'No']))).toBeNull();
  });

  it('lists the countries where the user may work freely', () => {
    expect(ask(q('In what countries do you have the unrestricted right to work?', []))).toBe('India');
  });

  it('treats a list of residence permits as a work permit question and leaves it to the user', () => {
    const f = q('Please select all that apply', ['US citizen', 'Green card holder', 'Refugee', 'None']);
    expect(mayUse(f, ALL)).toBe(true);
    expect(ask(f)).toBeNull();
  });
});

describe('legal facts', () => {
  it.each([
    ['Are you currently located in Belarus, Cuba, Iran, North Korea, Syria or Russia?', 'No'],
    ['Is your most recent country of citizenship one of Cuba, Iran, North Korea, Syria?', 'No'],
    ['Are you subject to any employment agreements or post-employment restrictions?', 'No'],
    ['Do you have a non-compete or non-solicitation agreement?', 'No'],
    ['Are you at least 18 years old?', 'Yes'],
    ['Are you a current or recent government official?', 'No'],
    ['Do you consent to BrightHire recording your interviews?', 'Yes'],
  ])('%s', (label, answer) => expect(ask(q(label))).toBe(answer));

  it('ticks "None of the above" on a list of sanctioned countries, and only there', () => {
    const list = ['Citizen of Cuba, Iran, North Korea or Syria', 'Resident of Russia or Belarus', 'None of the above'];
    const f = q('Please confirm whether any of these applies to you, for U.S. sanctions and export controls', list, { fieldType: 'select' });
    expect(ask(f)).toBe('None of the above');
    expect(ask(f, { saved: { facts: { restrictedCountry: true } } })).toBeNull();
    expect(ask(f, { saved: { facts: {} } })).toBeNull();
    expect(ask(q(f.label, ['Citizen of Cuba', 'Convicted of a crime', 'None of the above']))).toBeNull();
    const next = q('If you selected a response to the prior question other than “none of the above,” please confirm which applies', ['U.S. citizen', 'Citizen of a country other than Cuba, Iran or Syria', 'Not applicable (i.e., I selected “none of the above” for the prior question)']);
    expect(ask(next)).toBe(next.options![2]);
  });

  it('asks when the user’s wide answer was yes, because the form’s question may be narrower', () => {
    expect(ask(q('Do you have a non-compete agreement?'), { saved: { facts: { boundByAgreement: true } } })).toBeNull();
  });
  it('never guesses a question it has no answer for', () => {
    expect(ask(q('Have you ever been convicted of a felony?'))).toBeNull();
    expect(ask(q('I confirm I am not subject to a non-compete'))).toBeNull();
  });
  it('ticks over18 checkboxes and Yes/No button pairs once confirmed', () => {
    expect(ask(q('Are you at least 18 years old?', [], { fieldType: 'checkbox' }))).toBe('true');
    expect(ask(q('Are you at least 18 years old?', ['Yes', 'No'], { fieldType: 'checkbox' }))).toBe('true');
    expect(ask(q('Are you at least 18 years old?', [], { fieldType: 'checkbox' }), { saved: { facts: { over18: false } } })).toBeNull();
  });
});

describe('personal questions', () => {
  it('picks the form’s own words', () => {
    expect(ask(q('Gender', ['Male', 'Female', 'Decline To Self Identify']))).toBe('Female');
    expect(ask(q('How would you describe your gender?', ['Man', 'Woman', 'Non-binary', 'Prefer not to say']))).toBe('Woman');
    expect(ask(q('Race', ['Asian', 'White', 'Decline To Self Identify']))).toBe('Asian');
    expect(ask(q('Race/Ethnicity', ['East Asian', 'South Asian', 'White']))).toBe('South Asian');
    expect(ask(q('Are you Hispanic/Latino?', ['Yes', 'No', 'Decline To Self Identify']))).toBe('No');
    expect(ask(q('Veteran Status', ['I am not a protected veteran', 'I identify as one or more of the classifications of a protected veteran', "I don't wish to answer"]))).toBe('I am not a protected veteran');
  });
  it('knows a gender question by its choices, and prefers the plain word', () => {
    expect(ask(q('What do you identify as?', ['Male', 'Female', 'Prefer not to say']))).toBe('Female');
    expect(ask(q('What do you identify as?', ['Morning person', 'Night owl']))).toBeNull();
    expect(ask(q('How do you identify? (gender identity)', ['Cis-man', 'Cis-woman', 'Man', 'Woman']))).toBe('Woman');
    expect(ask(q('Você tem deficiência (Do you have a disability?)', ['Sim (Yes)', 'Não (No)', 'Prefiro não responder']), { saved: { traits: { disability: 'no' } } })).toBe('Não (No)');
    expect(ask(q('Protected Veteran Status', ['I am not a protected veteran', 'I identify as a veteran but not a protected veteran']))).toBe('I am not a protected veteran');
  });
  it('says the follow-up about several races does not apply', () => {
    const f = q('If you selected “Two or More Races” above, please select which races you identify with', ['Black', 'South Asian', 'Does not apply']);
    expect(ask(f)).toBe('Does not apply');
    expect(ask(f, { saved: { traits: { race: 'two or more' } } })).toBeNull();
  });
  it('declines only where the form has exactly one way to', () => {
    expect(ask(q('Disability Status', ['Yes, I have a disability', 'No, I do not have a disability', 'I do not want to answer']))).toBe('I do not want to answer');
    expect(ask(q('Disability Status', ['Yes', 'No']))).toBeNull();
  });
  it('asks when no option is plainly the user’s', () => {
    expect(ask(q('Race', ['East Asian', 'Southeast Asian', 'White']))).toBeNull();
    expect(ask(q('Gender and race', ['Male', 'Female']))).toBeNull();
  });
});

describe('privacy notices', () => {
  it('agrees to a privacy notice', () => {
    expect(ask(q('I acknowledge the candidate privacy notice', ['I acknowledge']))).toBe('I acknowledge');
    expect(ask(q('Please read our Privacy Policy', ['Yes, I agree', 'No']))).toBe('Yes, I agree');
    expect(ask(q('I have read the privacy notice', [], { fieldType: 'checkbox' }))).toBe('true');
  });
  it('knows a notice by its only choice or its help text', () => {
    expect(ask(q('Please review the linked document:', ['I acknowledge that I have read and understood the terms of the Example Candidate Privacy Notice.']))).toMatch(/^I acknowledge/);
    expect(ask(q('Point of Data Transfer', ['Acknowledge/Confirm'], { description: 'How we handle your data is in our Applicant Privacy Notice.' }))).toBe('Acknowledge/Confirm');
    expect(ask(q('Code of conduct', ['I agree'], { description: 'See also our Privacy Notice.' }))).toBeNull();
    expect(ask(q('Confidential Information', ['I agree'], { description: 'I will not disclose confidential data. See our Privacy Notice.' }))).toBeNull();
  });
  it('never agrees to a recording because the privacy policy is mentioned', () => {
    const label = 'We may use AI notetakers to transcribe conversations. See our candidate privacy policy. You may opt in or out.';
    expect(ask(q(label, ['Yes, I consent', 'No, I do not consent']), { saved: {} })).toBeNull();
  });
  it('leaves real choices about the user’s data to the user', () => {
    const agree = ['Agree', 'Do not agree'];
    expect(ask(q('(Optional) I agree that my personal information is given to an affiliate or subsidiary', agree))).toBeNull();
    expect(ask(q('I consent to Example using my data. It will be retained for up to 2 years.', ['I consent'], { description: 'See our privacy notice.' }))).toBeNull();
    expect(ask(q('I consent to reference checks on my personal information', agree))).toBeNull();
    expect(ask(q('May we share your personal data with third-party providers?', ['Yes', 'No']))).toBeNull();
  });
  it('ticks the survey box only when the user allowed exactly that', () => {
    const box = q('By checking this box, I consent to Example Corp collecting, storing, and processing my responses to the demographic data surveys above.*', [], { fieldType: 'checkbox' });
    expect(ask(box)).toBe('true');
    expect(ask(box, { use: { ...ALL, surveyConsent: false } })).toBeNull();
    expect(canSettle(box.label, { ...ALL, surveyConsent: false })).toBe(false);
  });
  it('never agrees to anything more', () => {
    expect(ask(q('Privacy notice and arbitration agreement', ['Confirmed']))).toBeNull();
    expect(ask(q('Privacy notice', ['Confirmed'], { description: 'By confirming you accept the arbitration agreement.' }))).toBeNull();
    expect(ask(q('Candidate AI Usage Attestation', ['I agree']))).toBeNull();
    expect(ask(q('I agree to the terms and conditions', ['I agree']))).toBeNull();
    expect(ask(q('May we retain your personal data for future opportunities?', ['Yes', 'No']))).toBeNull();
    expect(ask(q('Type your full name to agree to the NDA', []))).toBeNull();
    expect(ask(q('Privacy notice', ['I agree'], { signature: true }))).toBeNull();
  });
});

describe('permission and exact answers', () => {
  it('uses nothing the user has not allowed', () => {
    const none = { use: { eligibility: false, legal: false, traits: false, privacyNotices: false, surveyConsent: false, jobContact: false, noAiInterviews: false, truthful: false, askTerms: false, handsFree: false } };
    expect(ask(q('Will you require sponsorship?'), none)).toBeNull();
    expect(ask(q('Gender', ['Male', 'Female']), none)).toBeNull();
    expect(ask(q('Privacy notice', ['I agree']), none)).toBeNull();
    expect(ask(q('Are you located in Cuba, Iran or Syria?'), { use: { ...ALL, legal: false } })).toBeNull();
  });
  it('reuses the exact answer, for work permits only in the same country', () => {
    const own = { saved: { exact: [{ question: 'What is your visa status?', country: 'ireland', answer: 'None yet' }, { question: 'Have you ever been convicted of a felony?', country: null, answer: 'No' }] } };
    expect(ask(q('What is your visa status?', []), { ...own, ...abroad })).toBe('None yet');
    expect(ask(q('What is your visa status?', []), own)).toBeNull();
    expect(ask(q('Have you ever been convicted of a felony?'), own)).toBe('No');
  });
  it('knows which waiting questions can be settled in the app', () => {
    expect(canSettle('Will you require sponsorship?', ALL)).toBe(true);
    expect(canSettle('Candidate privacy notice', ALL)).toBe(true);
    expect(canSettle('Privacy notice and arbitration agreement', ALL)).toBe(false);
    expect(canSettle('Type your full name to agree to the NDA', ALL)).toBe(false);
    expect(canSettle('Will you require sponsorship?', { ...ALL, eligibility: false })).toBe(false);
  });
});

describe('answers given to one employer', () => {
  const exact = (question: string, answer: string) => ({ question, country: null, answer });
  it('say something about the user that holds for the others', () => {
    const known = withLearned({ traits: { race: 'asian' }, exact: [exact('Pronouns', 'They/them'), exact('Do you identify as transgender?', 'No'), exact('Select up to 2 ethnicities', 'South Asian'), exact('Do you consent to your interview being recorded?', 'Yes')] });
    expect(known.traits).toEqual({ race: 'south asian', pronouns: 'They/them', transgender: 'no' });
    expect(known.facts).toEqual({ recording: true });
  });
  it('say nothing when they differ, or hold several choices', () => {
    const known = withLearned({ exact: [exact('Do you consent to your interview being recorded?', 'Yes'), exact('May we record your interview?', 'No'), exact('Select up to 2 ethnicities', 'South Asian\nWhite')] });
    expect(known.facts).toBeUndefined();
    expect(known.traits).toEqual({});
  });
  it('asks when the user may work everywhere and still needs a sponsor everywhere', () => {
    const odd = { ...saved, elsewhere: { authorized: true, sponsorship: true } };
    expect(ask(q('Are you legally authorized to work in this country?'), { ...abroad, saved: odd })).toBeNull();
    expect(ask(q('Will you require visa sponsorship?'), { ...abroad, saved: odd })).toBe('Yes');
  });
  it('answers no to the LGBTQ+ question only from both saved answers', () => {
    const f = q('Do you identify as a member of the LGBTQ+ community?');
    expect(ask(f, { saved: { traits: { orientation: 'Straight', transgender: 'no' } } })).toBe('No');
    expect(ask(f, { saved: { traits: { orientation: 'Straight' } } })).toBeNull();
  });
});

describe('an answer that contradicts what was saved', () => {
  const status = q('What is your work authorization status?', [
    'I am authorized to work in this country due to my nationality', 'I have a valid work permit. I will not need to be sponsored', 'I have a valid work permit. I will need to be sponsored',
  ]);
  const needs = q('Will you now or in the future require sponsorship?');

  it('is noticed for the country it is about', () => {
    expect(clashesWithSaved(status, status.options![2], ctx())).toBe(true);
    expect(clashesWithSaved(status, status.options![0], ctx())).toBe(false);
    expect(clashesWithSaved(status, status.options![2], ctx(abroad))).toBe(false);
    expect(clashesWithSaved(needs, 'Yes', ctx())).toBe(true);
    expect(clashesWithSaved(needs, 'No', ctx(abroad))).toBe(true);
  });

  it('knows a job open worldwide is done from home when the answer comes back from the Inbox', () => {
    const { country } = personalIdentity(needs, { jobLocation: 'Remote, Global', jobCountries: ['worldwide'], homeCountry: 'India' });
    expect(country).toBe('india');
    expect(clashesWithSaved(needs, 'Yes', ctx({ jobLocation: country, homeCountry: null }))).toBe(true);
  });

  it('is not claimed without a saved answer or for other questions', () => {
    expect(clashesWithSaved(needs, 'Yes', ctx({ saved: {} }))).toBe(false);
    expect(clashesWithSaved(q('Gender', ['Man', 'Woman']), 'Man', ctx())).toBe(false);
  });

  it('is not used again from an earlier form', () => {
    const exact = [{ question: status.label, country: 'india', answer: status.options![2] }];
    expect(ask(status, { saved: { ...saved, exact } })).toBeNull();
    expect(ask(status, { saved: { ...saved, exact: [{ ...exact[0], answer: status.options![0] }] } })).toBe(status.options![0]);
  });
});

describe('what the saved answers settle about where the user is from', () => {
  const passport = (answer = 'India'): SavedPersonal => ({ ...saved, exact: [{ question: 'Passport Country', country: 'Remote, Global', answer }] });

  it('asks for the passport once, whatever job it is for', () => {
    expect(personalIdentity(q('Passport Country', []), abroad).country).toBeNull();
    expect(ask(q('Passport Country', []), { ...abroad, saved: passport() })).toBe('India');
  });

  it('lists the countries the user may work in, also for a job abroad', () => {
    expect(ask(q('In what countries do you have the unrestricted right to work?', []), abroad)).toBe('India');
  });

  const why = [
    'I am authorized to work in the country due to my nationality.',
    'I am authorized to work in the country based on a valid work permit. I do not need a company to sponsor my visa.',
    'I am not authorized to work in the country and will need visa support.',
  ];
  it('says "due to my nationality" only for the country of the passport', () => {
    const f = q('Are you legally authorized to work in that country without company support?', why, { fieldType: 'radio' });
    expect(ask(f, { saved: passport() })).toBe(why[0]);
    expect(ask(f, { saved: passport('Nepal') })).toBeNull();
    expect(ask(f)).toBeNull();
    expect(ask(f, { ...abroad, saved: passport() })).not.toBe(why[0]);
  });

  it('is no Overseas Citizen of India with an Indian passport', () => {
    const oci = q('Are you an Overseas Citizen of India (OCI) cardholder holding a foreign passport?');
    expect(ask(oci, { saved: passport() })).toBe('No');
    expect(ask(oci, { saved: passport('Canada') })).toBeNull();
    expect(ask(oci)).toBeNull();
    expect(ask(q('Are you an Indian citizen or an OCI cardholder?'), { saved: passport() })).toBeNull();
  });

  it('is no U.S. person when the user needs a sponsor there', () => {
    expect(ask(q('Are you a US person?'))).toBe('No');
    expect(ask(q('Are you a US person?'), { saved: { ...saved, elsewhere: null } })).toBeNull();
    const own = 'None of the above; I am a citizen of a different country';
    const f = q('Which of the following best describes your “U.S. person” status?', ['I am a U.S. person', 'I am a citizen of Cuba, Iran, North Korea, or Syria AND I am NOT a U.S. person', own]);
    expect(ask(f)).toBe(own);
    expect(ask(f, { saved: { ...saved, facts: {} } })).toBeNull();
  });
});
