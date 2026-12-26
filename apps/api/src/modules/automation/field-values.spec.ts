import { describe, it, expect } from 'vitest';
import type { ApplyField } from '../ats/ats.types';
import { acceptLlmAnswers, buildFieldDecisionPrompt, formatQa, fileRole, isLlmEligible, pendingToInboxQuestion, resolveFields, toInboxQuestion, describeQuestion } from './field-values';

const f = (over: Partial<ApplyField> & { key: string }): ApplyField => ({ label: over.key, fieldType: 'text', required: true, ...over });

describe('fileRole', () => {
  it.each([
    ['resume', 'Resume/CV', 'resume'],
    ['_systemfield_resume', 'Resume', 'resume'],
    ['cover_letter', 'Cover Letter', 'cover_letter'],
    ['portfolio', 'Portfolio PDF', 'other'],
  ])('%s / %s -> %s', (key, label, role) => {
    expect(fileRole({ key, label })).toBe(role);
  });
});

describe('resolveFields', () => {
  it('multiselect answers are wrapped in an array and asked as a single choice', () => {
    const field = f({ key: 'langs', label: 'Are you willing to relocate?', fieldType: 'multiselect', options: [{ label: 'Yes', value: '1' }, { label: 'No', value: '0' }] });
    const r = resolveFields([field], { willingToRelocate: false }, [], null);
    expect(r.values).toEqual([{ key: 'langs', value: ['No'] }]);
    expect(toInboxQuestion(field).fieldType).toBe('select');
  });

  it('only the resume is uploaded; missing required files are reported', () => {
    const r = resolveFields([f({ key: 'resume', fieldType: 'file' }), f({ key: 'transcript', label: 'Transcript', fieldType: 'file' })], {}, [], '/tmp/cv.pdf');
    expect(r.values).toEqual([{ key: 'resume', value: { filePath: '/tmp/cv.pdf' } }]);
    expect(r.missingFiles.map((x) => x.key)).toEqual(['transcript']);
  });

  it('routes required unknowns by sensitivity and leaves optional unknowns empty', () => {
    const r = resolveFields(
      [
        f({ key: 'a', label: 'Describe a hard project' }),
        f({ key: 'b', label: 'Salary expectations' }),
        f({ key: 'c', label: 'Anything else?', required: false }),
        f({ key: 'd', label: 'I agree to the terms and conditions', fieldType: 'checkbox' }),
        f({ key: 'e', label: 'Gender', required: false }),
        f({ key: 'g', label: 'Read this and type your name', meta: { signature: true } }),
      ],
      {},
      [],
      null,
    );
    expect(r.needsLlm.map((x) => x.key)).toEqual(['a']);
    expect(r.mustAsk.map((x) => x.key)).toEqual(['b']);
    expect(r.userOnly.map((x) => x.key)).toEqual(['d', 'g']);
    expect(r.values).toEqual([]);
  });

  it('isLlmEligible excludes sensitive labels and consent checkboxes', () => {
    expect(isLlmEligible(f({ key: 'x', label: 'Expected salary' }))).toBe(false);
    expect(isLlmEligible(f({ key: 'x', label: 'Gender' }))).toBe(false);
    expect(isLlmEligible(f({ key: 'x', label: 'How did you hear about us?' }))).toBe(false);
    for (const label of ['Have you ever interviewed at Example before?', 'Are you able to join a 24x7 on-call rota?', 'Please rank the following roles in order of preference', 'Do you consent to us sharing your resume and contact details with our partners?', 'Please tell us whether you have previously worked at, or are currently working at PricewaterhouseCoopers (PwC).']) {
      expect(isLlmEligible(f({ key: 'x', label, fieldType: 'select' }))).toBe(false);
    }
    expect(isLlmEligible(f({ key: 'x', label: 'Have you ever worked at MongoDB before?', fieldType: 'select' }))).toBe(false);
    expect(isLlmEligible(f({ key: 'x', label: 'Do you have any outside business activities you would continue?', fieldType: 'select' }))).toBe(false);
    expect(isLlmEligible(f({ key: 'x', label: 'Do you have any relatives working for our company?', fieldType: 'radio' }))).toBe(false);
    expect(isLlmEligible(f({ key: 'x', label: 'Are you related to, or in a relationship with, anyone that works for Example? If yes, what is your relationship to them?' }))).toBe(false);
    expect(isLlmEligible(f({ key: 'x', label: 'This role requires three office days a week. Do you acknowledge and agree to this requirement?', fieldType: 'select' }))).toBe(false);
    expect(isLlmEligible(f({ key: 'x', label: 'Have you held a position in any government or state-owned enterprise?', fieldType: 'select' }))).toBe(false);
    expect(isLlmEligible(f({ key: 'x', label: 'Which AI tools do you have experience with?' }))).toBe(true);
    expect(isLlmEligible(f({ key: 'x', label: 'Tell us about yourself', fieldType: 'textarea' }))).toBe(true);
  });
});

describe('acceptLlmAnswers', () => {
  it('refuses a written "Yes, ..." to a question that asks for more than the resume shows', () => {
    const field = f({ key: 'q', label: 'Do you have experience running Kubernetes at scale for AI workloads?', fieldType: 'textarea' });
    const say = (answer: string) => acceptLlmAnswers([field], [{ key: 'q', answer, evidence: 'Deployed services on Kubernetes' }], 'Deployed services on Kubernetes.').accepted.length;
    expect(say('Yes, I deployed services on Kubernetes.')).toBe(0);
    expect(say('I deployed services on Kubernetes.')).toBe(1);
  });

  it('refuses a bare yes or no to an open question, however well quoted', () => {
    const why = f({ key: 'q', label: 'Why do you want to work here?', fieldType: 'textarea' });
    const does = f({ key: 'q', label: 'Have you used Rust?' });
    const say = (x: typeof why, answer: string) => acceptLlmAnswers([x], [{ key: 'q', answer, evidence: 'built a payments platform in Rust' }], 'Built a payments platform in Rust.').rejectedKeys;
    expect(say(why, 'No')).toEqual(['q']);
    expect(say(does, 'Yes')).toEqual([]);
  });

  const field = f({ key: 'q', label: 'Tell us about yourself', fieldType: 'textarea' });
  const corpus = 'Senior engineer who built a payments platform in Rust.';

  it('requires a verbatim (normalised) evidence quote of 8+ chars from the corpus', () => {
    const ok = acceptLlmAnswers([field], [{ key: 'q', answer: 'I build payments systems.', evidence: 'built a payments platform in Rust' }], corpus);
    expect(ok.accepted).toEqual([{ key: 'q', value: 'I build payments systems.' }]);
    for (const evidence of ['made up quote here', 'Rust', null]) {
      const bad = acceptLlmAnswers([field], [{ key: 'q', answer: 'x', evidence: evidence as any }], corpus);
      expect(bad.accepted).toEqual([]);
      expect(bad.rejectedKeys).toEqual(['q']);
    }
  });

  it('ignores answers for keys we did not ask about and empty answers', () => {
    expect(acceptLlmAnswers([field], [{ key: 'other', answer: 'x', evidence: 'built a payments platform' }], corpus).rejectedKeys).toEqual(['q']);
    expect(acceptLlmAnswers([field], [{ key: 'q', answer: '  ', evidence: 'built a payments platform' }], corpus).accepted).toEqual([]);
  });

  it('a choice field with no known options can never be answered by the model', () => {
    const sel = f({ key: 's', label: 'Level', fieldType: 'select' });
    expect(acceptLlmAnswers([sel], [{ key: 's', answer: 'Senior', evidence: 'Senior engineer who built' }], corpus).accepted).toEqual([]);
  });
});

describe('pendingToInboxQuestion', () => {
  it('keys by selector, falls back to the normalised text, keeps options', () => {
    expect(pendingToInboxQuestion({ question: 'Why us?', selector: '#why', fieldType: 'textarea', required: true })).toEqual({ key: '#why', label: 'Why us?', fieldType: 'textarea', required: true });
    const q = pendingToInboxQuestion({ question: 'Pick one!', options: ['A', 'B'] });
    expect(q).toMatchObject({ key: 'pick_one', options: ['A', 'B'], fieldType: 'text', required: true });
  });
});

describe('derived answers in resolveFields', () => {
  const opt = (label: string) => ({ label, value: label });
  it('passes the context through and records the basis', () => {
    const field = f({ key: 'e', label: 'Have you previously worked at or consulted for GitLab?', fieldType: 'radio', options: [opt('Yes'), opt('No')] });
    const r = resolveFields([field], { city: 'Mumbai', country: 'India' }, [], null, { companyName: 'GitLab', resumeCompanies: ['Initech'], resumeText: 'Initech' });
    expect(r.values).toEqual([{ key: 'e', value: 'No' }]);
    expect(r.bases.e).toBe('GitLab not in your work history');
  });
  it('without context nothing is derived and the field goes to the user', () => {
    const field = f({ key: 'e', label: 'Have you previously worked at or consulted for GitLab?', fieldType: 'radio', options: [opt('Yes'), opt('No')] });
    const r = resolveFields([field], {}, [], null);
    expect(r.values).toEqual([]);
    expect(r.mustAsk.length + r.needsLlm.length).toBe(1);
  });
  it('a technology-years question with the tech on the resume is not answered with total years', () => {
    const field = f({ key: 'g', label: 'How many years of experience do you have writing Go or Ruby?', fieldType: 'radio', options: [opt('None'), opt('1-3 Years'), opt('3-6 Years')] });
    const r = resolveFields([field], { yearsExperience: 4 }, [], null, { resumeText: 'Backend in Go', resumeCompanies: [] });
    expect(r.values).toEqual([]);
  });
});

describe('QA bank as grounding', () => {
  const field = f({ key: 'q', label: 'Preferred stack?' });
  const qa = [{ question: 'Favourite tool?', answer: 'I mostly use Kafka for streaming' }];
  it('formatQa and the prompt include previous answers', () => {
    expect(formatQa(qa)).toBe('Q: Favourite tool?\nA: I mostly use Kafka for streaming');
    const prompt = buildFieldDecisionPrompt({ jobTitle: 'J', company: 'C', jobDescription: '', resumeText: 'r', profile: {}, fields: [field], qa });
    expect(prompt).toContain('PREVIOUS ANSWERS');
    expect(prompt).toContain('I mostly use Kafka for streaming');
  });
  it('an evidence quote from a previous answer is accepted', () => {
    const res = acceptLlmAnswers([field], [{ key: 'q', answer: 'Kafka', evidence: 'I mostly use Kafka for streaming' }], `resume text\n${formatQa(qa)}`);
    expect(res.accepted).toEqual([{ key: 'q', value: 'Kafka' }]);
  });
});

describe('acceptLlmAnswers: multiselect', () => {
  const field: any = {
    key: 'langs', label: 'Which languages have you used? Select all that apply.', fieldType: 'multiselect', required: true,
    options: ['Ruby', 'Python', 'JavaScript or TypeScript', 'Another language', 'None'].map((l) => ({ label: l, value: l })),
  };
  const corpus = 'Skills: Python, SQL, JavaScript, HTML, CSS. Built Flask APIs in Python.';

  it('keeps every grounded option, not just one', () => {
    const r = acceptLlmAnswers([field], [{ key: 'langs', answer: null, choices: ['Python', 'JavaScript or TypeScript'], evidence: 'Skills: Python, SQL, JavaScript' }], corpus);
    expect(r.accepted).toEqual([{ key: 'langs', value: ['Python', 'JavaScript or TypeScript'] }]);
  });

  it('drops options not in the resume, invented labels and catch-alls', () => {
    const r = acceptLlmAnswers([field], [{ key: 'langs', answer: null, choices: ['Python', 'Ruby', 'Go', 'Another language'], evidence: 'Skills: Python, SQL, JavaScript' }], corpus);
    expect(r.accepted).toEqual([{ key: 'langs', value: ['Python'] }]);
  });

  it('rejects when nothing grounded remains or the evidence quote is missing', () => {
    expect(acceptLlmAnswers([field], [{ key: 'langs', answer: null, choices: ['Ruby'], evidence: 'Skills: Python, SQL, JavaScript' }], corpus).rejectedKeys).toEqual(['langs']);
    expect(acceptLlmAnswers([field], [{ key: 'langs', answer: null, choices: ['Python'], evidence: null }], corpus).rejectedKeys).toEqual(['langs']);
  });
});

describe('questions only the user may answer', () => {
  const visa = f({ key: 'q1', label: 'Will you require visa sponsorship?', fieldType: 'radio', options: [{ label: 'Yes', value: '1' }, { label: 'No', value: '0' }] });
  it('are reported separately, never filled from a saved answer', () => {
    const r = resolveFields([visa], {}, [{ question: visa.label, answer: 'No' }], null);
    expect(r).toMatchObject({ values: [], needsLlm: [], mustAsk: [] });
    expect(r.userOnly.map((x) => x.key)).toEqual(['q1']);
  });
  it('never reach the model, not even as a previous answer', () => {
    expect(isLlmEligible(visa)).toBe(false);
    expect(formatQa([{ question: visa.label, answer: 'No' }, { question: 'Why us?', answer: 'I use the product' }])).toBe('Q: Why us?\nA: I use the product');
  });
});

describe('describeQuestion entity decoding', () => {
  it('decodes double-escaped HTML so no &ldquo; codes reach the user', () => {
    const html = '&lt;p&gt;Rubrik (the &amp;ldquo;Company&amp;rdquo;) &amp;amp; you&amp;#8217;re bound. &lt;a href=&quot;https://example.com/nda&quot;&gt;Read it&lt;/a&gt;&lt;/p&gt;';
    const { description, links } = describeQuestion(html);
    expect(description).toBe('Rubrik (the “Company”) & you’re bound. Read it');
    expect(links).toEqual([{ text: 'Read it', url: 'https://example.com/nda' }]);
  });

  it('keeps literal angle brackets in plain text and decodes normal HTML', () => {
    expect(describeQuestion('<p>Salary &gt; 10 &amp; &lsquo;ok&rsquo;</p>').description).toBe('Salary > 10 & ‘ok’');
  });
});

describe('answers only the user can give', () => {
  const visa = f({ key: 'v', label: 'Will you now or in the future require sponsorship?', fieldType: 'select', options: [{ label: 'Yes', value: '1' }, { label: 'No', value: '0' }] });
  const nda = f({ key: 's', label: 'Type your name to accept the NDA' });
  const felony = f({ key: 'x', label: 'Have you ever been convicted of a felony?', fieldType: 'select', options: visa.options });
  const use = { eligibility: true, legal: true, traits: true, privacyNotices: true, surveyConsent: true, jobContact: true, noAiInterviews: true, truthful: true, askTerms: false, handsFree: false };
  const ctx = { use, jobLocation: 'Pune, India', saved: { work: { india: { authorized: true, sponsorship: false } } } };

  it('fills what the user saved, asks what they allowed, and leaves signatures on the page', () => {
    const r = resolveFields([visa, nda, felony], {}, [], null, undefined, ctx);
    expect(r.values).toEqual([{ key: 'v', value: 'No' }]);
    expect(r.personalKeys).toEqual(['v']);
    expect(r.personal.map((x) => x.key)).toEqual(['x']);
    expect(r.userOnly.map((x) => x.key)).toEqual(['s']);
  });
  it('fills nothing without permission', () => {
    const r = resolveFields([visa, nda, felony], {}, [], null, undefined, { ...ctx, use: { eligibility: false, legal: false, traits: false, privacyNotices: false, surveyConsent: false, jobContact: false, noAiInterviews: false, truthful: false, askTerms: false, handsFree: false } });
    expect(r.values).toEqual([]);
    expect(r.userOnly).toHaveLength(3);
  });
  it('never offers them to the model', () => {
    for (const x of [visa, nda, felony]) expect(isLlmEligible(x)).toBe(false);
  });
});

describe('yes from AI to an experience question', () => {
  const corpus = 'Built a Kubernetes monitoring tool in Go.';
  const say = (label: string) => acceptLlmAnswers(
    [{ key: 'q', label, fieldType: 'radio', required: true, selector: '', options: [{ label: 'Yes', value: 'Yes' }, { label: 'No', value: 'No' }] }],
    [{ key: 'q', answer: 'Yes', evidence: 'Built a Kubernetes monitoring tool' }], corpus).accepted.length;
  it('stands only when the resume shows all it asks', () => {
    expect(say('Do you have experience with Kubernetes?')).toBe(1);
    expect(say('Do you have experience with Kubernetes and Terraform?')).toBe(0);
    expect(say('Do you have experience running Kubernetes at scale for AI workloads across several clouds?')).toBe(0);
  });
});
