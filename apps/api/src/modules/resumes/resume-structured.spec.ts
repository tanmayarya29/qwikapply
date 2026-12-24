import { describe, it, expect } from 'vitest';
import { checkGrounding, restoreFacts, fromStructured, toStructured } from './resume-structured';

const master = {
  personalInfo: { name: 'Sample Person', email: 'sample@example.com', phone: '', location: 'Springfield', linkedin: 'https://example.com/in/sample' },
  summary: 'Backend engineer.',
  experience: [
    { company: 'Example Corp', role: 'Software Engineer', location: 'Remote', startDate: 'Jan 2020', endDate: 'Present', bullets: ['Built APIs', 'Ran on-call'] },
    { company: 'Sample Labs', role: 'Intern', startDate: 'Jun 2019', endDate: 'Aug 2019', bullets: [] },
  ],
  education: [{ institution: 'Test University', degree: 'BSc', field: 'Computer Science', startDate: '2015', endDate: '2019' }],
  skills: ['TypeScript', 'SQL'],
  certifications: [{ name: 'Sample Cert' }],
  _rawText: 'raw',
};

describe('toStructured / fromStructured', () => {
  it('reads the legacy shape and tolerates garbage', () => {
    const s = toStructured(master);
    expect(s.experience[0]).toMatchObject({ company: 'Example Corp', title: 'Software Engineer', start: 'Jan 2020', end: 'Present' });
    expect(s.education[0].school).toBe('Test University');
    expect(s.links).toEqual([{ label: 'LinkedIn', url: 'https://example.com/in/sample' }]);
    expect(toStructured('not json').experience).toEqual([]);
    expect(toStructured(null).skills).toEqual([]);
  });

  it('round-trips and keeps legacy keys and internal _ keys', () => {
    const s = toStructured(master);
    s.experience[0].bullets.push('Added tests');
    const back = fromStructured(s, master) as any;
    expect(back._rawText).toBe('raw');
    expect(back.experience[0].role).toBe('Software Engineer');
    expect(back.experience[0].bullets).toHaveLength(3);
    expect(back.personalInfo.linkedin).toBe('https://example.com/in/sample');
    expect(toStructured(back).experience[0].title).toBe('Software Engineer');
  });
});

describe('checkGrounding', () => {
  const tailored = (mut: (c: any) => void) => {
    const c = JSON.parse(JSON.stringify(master));
    mut(c);
    return c;
  };

  it('accepts rephrased bullets, reordering, case/punctuation changes and Present/Current', () => {
    const t = tailored((c) => {
      c.experience.reverse();
      c.experience[1].bullets = ['Designed and built REST APIs'];
      c.experience[1].company = 'EXAMPLE CORP.';
      c.experience[1].endDate = 'current';
      c.summary = 'Backend engineer focused on APIs.';
    });
    expect(checkGrounding(master, t)).toEqual({ ok: true, violations: [] });
  });

  it.each([
    ['employer', (c: any) => c.experience.push({ company: 'Invented Inc', role: 'Software Engineer', startDate: 'Jan 2020', endDate: 'Present' })],
    ['job title', (c: any) => (c.experience[0].role = 'Staff Engineer')],
    ['school', (c: any) => (c.education[0].institution = 'Other College')],
    ['degree', (c: any) => (c.education[0].degree = 'PhD')],
    ['date', (c: any) => (c.experience[0].startDate = 'Jan 2018')],
    ['certification', (c: any) => c.certifications.push({ name: 'Made Up Cert' })],
  ])('rejects an added %s', (kind, mut) => {
    const r = checkGrounding(master, tailored(mut));
    expect(r.ok).toBe(false);
    expect(r.violations.join(' ')).toContain(kind);
  });

  describe('after restoreFacts', () => {
    const check = (mut: (c: any) => void) => checkGrounding(master, restoreFacts(master, tailored(mut)));

    it('accepts facts from the master written another way, and puts the master’s own wording back', () => {
      const mut = (c: any) => {
        const e = c.education[0];
        e.degree = `${e.degree} in ${e.field}`;
        e.startDate = `${e.startDate} – ${e.endDate}`;
        c.experience[0].startDate = `${c.experience[0].startDate} – ${c.experience[0].endDate}`;
        c.experience[0].bullets = ['Reworded'];
        c.personalInfo.phone = 'garbled';
      };
      expect(check(mut).ok).toBe(true);
      const out = toStructured(restoreFacts(master, tailored(mut)));
      const orig = toStructured(master);
      expect(out.education).toEqual(orig.education);
      expect(out.contact).toEqual(orig.contact);
      expect(out.experience[0]).toEqual({ ...orig.experience[0], bullets: ['Reworded'] });
    });

    it('still rejects invented employers, schools and certifications', () => {
      expect(check((c) => c.experience.push({ company: 'Invented Inc', role: 'Software Engineer', startDate: 'Jan 2020', endDate: 'Present' })).ok).toBe(false);
      expect(check((c) => c.education.push({ institution: 'Other College', degree: 'PhD' })).ok).toBe(false);
      expect(check((c) => c.certifications.push({ name: 'Made Up Cert' })).ok).toBe(false);
    });
  });

  it('rejects an empty or unreadable tailored version', () => {
    expect(checkGrounding(master, { _legacyRaw: 'oops' }).ok).toBe(false);
  });
});
