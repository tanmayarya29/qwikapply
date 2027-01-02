import { describe, it, expect } from 'vitest';
import {
  CandidateJob, asJsonObject, parseJsonArray, filterCandidates, locationMatches, jobEmbeddingText, resumeEmbeddingText, validateRerank, vectorLiteral, windowDays,
} from './matching.logic';

const now = new Date('2026-06-01T00:00:00Z');
const day = 24 * 3600 * 1000;

function job(over: Partial<CandidateJob> & { id: string }): CandidateJob {
  return {
    companyId: 'c1', title: 'Backend Engineer', location: 'Berlin', description: 'Build APIs', postedAt: null,
    company: { name: 'Acme' }, ...over,
  };
}
const follows = [{ companyId: 'c1', keywords: [] as string[] }];
const noPrefs = { excludeCompanies: [] as string[], remoteOnly: false, locations: [] as string[] };

describe('filterCandidates: abroad and remote', () => {
  const india = { ...noPrefs, locations: ['India', 'Remote'] };
  const ids = (jobs: CandidateJob[], prefs: Parameters<typeof filterCandidates>[2]) => filterCandidates(jobs, follows, prefs, now).map((j) => j.id);
  const jobs = [
    job({ id: 'pune', location: 'Pune', countries: ['india'] }),
    job({ id: 'offered', location: 'Berlin', countries: ['germany'], sponsorship: 'offered' }),
    job({ id: 'listed', location: 'London', countries: ['united kingdom'], company: { name: 'Acme', sponsorCountries: ['united kingdom'] } }),
    job({ id: 'listed-elsewhere', location: 'Berlin', countries: ['germany'], company: { name: 'Acme', sponsorCountries: ['united kingdom'] } }),
    job({ id: 'refused', location: 'London', countries: ['united kingdom'], sponsorship: 'unlikely', company: { name: 'Acme', sponsorCountries: ['united kingdom'] } }),
    job({ id: 'nothing-known', location: 'Paris', countries: ['france'] }),
  ];
  it('adds jobs abroad only when asked, and only with a visa offered or likely', () => {
    expect(ids(jobs, india)).toEqual(['pune']);
    expect(ids(jobs, { ...india, abroadIfSponsored: true })).toEqual(['pune', 'offered', 'listed']);
  });
  it('with it on, hides unsponsored jobs abroad even in places the user chose', () => {
    const prefs = { ...india, locations: ['India', 'London', 'Paris', 'Remote'], abroadIfSponsored: true };
    expect(ids(jobs, { ...prefs, home: ['india'] })).toEqual(['pune', 'offered', 'listed']);
    expect(ids(jobs, { ...prefs, locations: [], home: ['india'] })).toEqual(['pune', 'offered', 'listed']);
    expect(ids(jobs, prefs)).toContain('nothing-known'); // no country in the profile: nothing is "abroad"
    const anyone = job({ id: 'anyone', location: 'Remote, Worldwide', remote: true, countries: ['worldwide'] });
    expect(ids([anyone], { ...prefs, home: ['india'] })).toEqual(['anyone']);
  });
  it('drops a remote job whose post limits it to other countries', () => {
    const remote = [
      job({ id: 'us-by-post', location: 'Remote', remote: true, countries: ['united states'] }),
      job({ id: 'anyone', location: 'Remote, Worldwide', remote: true, countries: ['worldwide'] }),
      job({ id: 'unstated', location: 'Remote', remote: true, countries: [] }),
    ];
    expect(ids(remote, india)).toEqual(['anyone', 'unstated']);
    expect(ids(remote, { ...india, remoteOnly: true })).toEqual(['anyone', 'unstated']);
    expect(ids(remote, noPrefs)).toHaveLength(3);
  });
});

describe('filterCandidates', () => {
  it('drops jobs of companies that are not followed', () => {
    expect(filterCandidates([job({ id: 'a', companyId: 'zzz' })], follows, noPrefs, now)).toEqual([]);
  });
  it('applies monitor keywords to titles only', () => {
    const jobs = [job({ id: 'a', title: 'Staff Backend Engineer' }), job({ id: 'b', title: 'Designer', description: 'backend' })];
    const out = filterCandidates(jobs, [{ companyId: 'c1', keywords: ['backend'] }], noPrefs, now);
    expect(out.map((j) => j.id)).toEqual(['a']);
  });
  it('drops jobs asking for more years than the limit, or another graduating batch; keeps ones that state nothing', () => {
    const jobs = [
      job({ id: 'ok', description: '0-1 years of experience' }),
      job({ id: 'many', description: 'Minimum 4 years of experience required' }),
      job({ id: 'senior', title: 'Senior Backend Engineer' }),
      job({ id: 'batch24', description: 'Open to the 2024 batch only' }),
      job({ id: 'batch25', description: 'Class of 2025 welcome' }),
      job({ id: 'silent', description: 'Build APIs' }),
    ];
    const out = filterCandidates(jobs, follows, { ...noPrefs, maxYearsRequired: 1, graduationYears: [2025] }, now);
    expect(out.map((j) => j.id)).toEqual(['ok', 'batch25', 'silent']);
    expect(filterCandidates(jobs, follows, noPrefs, now)).toHaveLength(6);
  });
  it('excludes companies by name (case-insensitive)', () => {
    const out = filterCandidates([job({ id: 'a' })], follows, { ...noPrefs, excludeCompanies: ['ACME'] }, now);
    expect(out).toEqual([]);
  });
  it('remoteOnly keeps only remote-looking roles', () => {
    const jobs = [job({ id: 'a', location: 'Remote - EU' }), job({ id: 'b', location: 'Berlin' }), job({ id: 'c', title: 'Remote SRE', location: null })];
    expect(filterCandidates(jobs, follows, { ...noPrefs, remoteOnly: true }, now).map((j) => j.id)).toEqual(['a', 'c']);
  });
  it('knows which cities belong to a country, and which remote jobs are tied to another one', () => {
    const fits = (location: string, wanted: string[], title = 'Backend Engineer', description = '') => locationMatches({ title, location, description }, wanted);
    for (const l of ['Bengaluru', 'Bangalore, IND', 'Hybrid in Pune', 'Remote - India', 'Remote, Global', 'Remote', 'APAC (Remote)', 'London; Bengaluru', '']) {
      expect([l, fits(l, ['India', 'Remote'])]).toEqual([l, true]);
    }
    for (const l of ['Remote, Canada', 'Remote - US', 'United States', 'San Francisco, CA', 'London', 'New York, NY (Remote)', 'Indianapolis, IN']) {
      expect([l, fits(l, ['India', 'Remote'])]).toEqual([l, false]);
    }
    // Talk of remote work in the description does not make a US job remote.
    expect(fits('United States', ['India', 'Remote'], 'Engineer', 'Our remote working model')).toBe(false);
    expect(fits('Remote, Canada', ['Remote'])).toBe(true);
    expect(fits('Dubai', ['UAE'])).toBe(true);
    expect(fits('Riyadh', ['Gulf'])).toBe(true);
    expect(fits('Berlin', ['Europe'])).toBe(true);
    expect(fits('Austin, TX', ['usa'])).toBe(true);
    expect(fits('Austin, US', ['India', 'Remote'], 'Distributed Systems Engineer')).toBe(false);
    expect(fits('Patna, Bihar', ['India'])).toBe(true);
    // A city means that city.
    expect(fits('Mumbai', ['Pune'])).toBe(false);
    expect(fits('Remote - India', ['Pune'])).toBe(true);
  });
  it('location preference is lenient: unknown location and remote pass, mismatches do not', () => {
    const jobs = [
      job({ id: 'a', location: 'Berlin, Germany' }),
      job({ id: 'b', location: null }),
      job({ id: 'c', location: 'Remote' }),
      job({ id: 'd', location: 'Tokyo' }),
    ];
    const out = filterCandidates(jobs, follows, { ...noPrefs, locations: ['Berlin'] }, now);
    expect(out.map((j) => j.id)).toEqual(['a', 'b', 'c']);
  });
  it('drops jobs posted more than 60 days ago but keeps unknown dates', () => {
    const jobs = [
      job({ id: 'old', postedAt: new Date(now.getTime() - 61 * day) }),
      job({ id: 'new', postedAt: new Date(now.getTime() - 10 * day) }),
      job({ id: 'unk', postedAt: null }),
    ];
    expect(filterCandidates(jobs, follows, noPrefs, now).map((j) => j.id)).toEqual(['new', 'unk']);
  });
  it('gives jobs in the user’s own country 120 days', () => {
    const jobs = ['india', 'germany'].flatMap((c) => [90, 121].map((d) => job({ id: `${c}-${d}`, countries: [c], postedAt: new Date(now.getTime() - d * day) })));
    expect(filterCandidates(jobs, follows, { ...noPrefs, home: ['india'] }, now).map((j) => j.id)).toEqual(['india-90']);
  });
});

describe('validateRerank', () => {
  const batch = new Set(['a', 'b']);
  it('drops foreign and duplicate jobIds and malformed entries', () => {
    const out = validateRerank(
      { matches: [{ jobId: 'a', score: 80, reason: 'x' }, { jobId: 'zzz', score: 99, reason: 'y' }, { jobId: 'a', score: 10, reason: 'dup' }, { jobId: 'b', score: 'n/a' }, null] },
      batch,
    );
    expect(out).toEqual([{ jobId: 'a', score: 80, reason: 'x' }]);
  });
  it('rounds and clamps scores and truncates reasons to 140 chars', () => {
    const out = validateRerank([{ jobId: 'a', score: 140.6, reason: 'r'.repeat(300) }, { jobId: 'b', score: -5, reason: 'ok' }], batch);
    expect(out[0].score).toBe(100);
    expect(out[0].reason).toHaveLength(140);
    expect(out[1].score).toBe(0);
  });
});

describe('text + vector helpers', () => {
  it('vectorLiteral formats pgvector text and rejects non-finite values', () => {
    expect(vectorLiteral([0.5, -1, 2])).toBe('[0.5,-1,2]');
    expect(() => vectorLiteral([NaN])).toThrow();
    expect(() => vectorLiteral([])).toThrow();
  });
  it('jobEmbeddingText caps the description at 6000 chars', () => {
    const t = jobEmbeddingText({ title: 'T', location: 'L', description: 'x'.repeat(9000) });
    expect(t.length).toBeLessThan(6020);
    expect(t.startsWith('T\nL\n')).toBe(true);
  });
  it('resumeEmbeddingText uses summary, skills and recent experience', () => {
    const t = resumeEmbeddingText({
      summary: 'Backend dev', skills: ['TypeScript', { name: 'NestJS' }],
      experience: [{ role: 'Engineer', company: 'Foo', bullets: ['Built X'] }],
    });
    expect(t).toContain('Backend dev');
    expect(t).toContain('TypeScript, NestJS');
    expect(t).toContain('Engineer at Foo');
    expect(t).toContain('- Built X');
  });
});

describe('Json column readers', () => {
  it('parseJsonArray reads native arrays and tolerates legacy strings', () => {
    expect(parseJsonArray([' a ', 'b', 3, ''])).toEqual(['a', 'b']);
    expect(parseJsonArray('["x","y"]')).toEqual(['x', 'y']);
    expect(parseJsonArray('Bangalore, Remote')).toEqual(['Bangalore', 'Remote']);
    expect(parseJsonArray(null)).toEqual([]);
    expect(parseJsonArray({ a: 1 })).toEqual([]);
  });
  it('asJsonObject only returns objects', () => {
    expect(asJsonObject({ a: 1 })).toEqual({ a: 1 });
    expect(asJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(asJsonObject([1])).toBeNull();
    expect(asJsonObject('nope')).toBeNull();
    expect(asJsonObject(null)).toBeNull();
  });
});

describe('filterCandidates: posted within', () => {
  it('keeps only dated posts inside the window, at home too', () => {
    const jobs = [job({ id: 'new', postedAt: new Date(now.getTime() - 2 * day) }), job({ id: 'old', postedAt: new Date(now.getTime() - 8 * day) }), job({ id: 'undated' })];
    const ids = (within: string) => filterCandidates(jobs, follows, { ...noPrefs, maxPostAgeDays: windowDays(within) }, now).map((j) => j.id);
    expect(ids('week')).toEqual(['new']);
    expect(ids('day')).toEqual([]);
    expect(ids('month')).toEqual(['new', 'old', 'undated']);
  });
});
