import { describe, expect, it } from 'vitest';
import { checkLink } from './official-sites';
import { parseAdvert, parseCount, parseExams, parseFeed } from './upsc';

// Made-up notice in the layout UPSC uses (checked by hand against advertisements 15/2026 and 16/2026).
const ADVERT = `ADVERTISEMENT NO. 99/2030
(THE VACANCIES IN THIS ADVERTISEMENT ARE PUBLISHED ON 1st JANUARY, 2030. HOWEVER, THE ONLINE APPLICATION WINDOW
SHALL OPEN FROM 14th JANUARY, 2030 AND CLOSE ON 3rd FEBRUARY, 2030)
1. (Vacancy No. 30019901426) Three vacancies for the post of Junior Test
Officer (Example) in the Railway Board, Ministry of Railways.
RESERVATION POSITION: (UR-03)
PAY SCALE: Level- 8 in the Pay Matrix as per 7th CPC. AGE: 30 years for UR. The age is further relaxable upto 10 years for PwBD.
ESSENTIAL QUALIFICATIONS: (A) EDUCATIONAL: Master’s degree in Psychology. DESIRABLE: Doctorate. DUTIES: Testing.
2. (Vacancy No. 30019902126) Twenty-One vacancies for the post of Sample Officer in the Development Department, Government of NCT of Delhi.
PAY SCALE: Level- 10 plus NPA. AGE: 35 years for UR/EWS, 40 years for SC. The age is further relaxable upto 10 years for PwBD.
ESSENTIAL QUALIFICATIONS: EDUCATIONAL: i. A recognised veterinary qualification.
CLOSING DATE FOR SUBMISSION THROUGH WEBSITE IS 1800 HRS ON 03-02-2030.
Candidates are required to pay a fee of Rs. 25/- (Rupees Twenty five). No fee for SC/ST/PwBD/Women candidates.`;

describe('UPSC advertisement', () => {
  it('reads each post, the dates in India time, the fee and the age limits', () => {
    const a = parseAdvert(ADVERT);
    expect(a.opensAt?.toISOString()).toBe('2030-01-13T18:30:00.000Z');
    expect(a.closesAt?.toISOString()).toBe('2030-02-03T12:30:00.000Z');
    expect(a).toMatchObject({ feeRupees: 25, feeExempt: 'SC, ST, PwBD and women' });
    expect(a.posts).toEqual([
      { number: '30019901426', title: 'Junior Test Officer (Example)', organisation: 'Railway Board, Ministry of Railways', vacancies: 3, payLevel: '8', ageLimits: { limits: { UR: 30 }, extraForDisability: 10 }, qualifications: ['Master’s degree'] },
      { number: '30019902126', title: 'Sample Officer', organisation: 'Development Department, Government of NCT of Delhi', vacancies: 21, payLevel: '10', ageLimits: { limits: { UR: 35, EWS: 35, SC: 40 }, extraForDisability: 10 }, qualifications: ['Veterinary degree'] },
    ]);
  });
  it('leaves unknown facts empty instead of guessing', () => {
    expect(parseAdvert('A notice about something else.')).toEqual({ opensAt: null, closesAt: null, feeRupees: null, feeExempt: null, posts: [] });
  });
  it.each([['Fourteen', 14], ['One Hundred and Five', 105], ['12', 12], ['Several', null]])('count %s', (w, n) => expect(parseCount(w)).toBe(n));
});

it('takes only UPSC’s own PDFs from the feed, once each', () => {
  const item = (no: string, link: string) => `<item><title>x</title><link>${link}</link><description>Advertisement No ${no}</description></item>`;
  const xml = `<rss><channel>${item('16-2026', 'https://www.upsc.gov.in/uploads/a.pdf')}${item('16/2026', 'https://www.upsc.gov.in/uploads/b.pdf')}${item('17/2026', 'https://evil.example/c.pdf')}</channel></rss>`;
  expect(parseFeed(xml)).toEqual([{ noticeNo: '16/2026', url: 'https://www.upsc.gov.in/uploads/a.pdf' }]);
});

it('reads the examinations table and marks departmental ones', () => {
  const row = (slug: string, t: string, no: string, exam: string, last: string) => `<tr><td><a href="/active-examinations/${slug}/">${t}</a></td><td>${no}</td><td>${exam}</td><td>${last}</td></tr>`;
  const exams = parseExams(`<table><tr><th>Name</th></tr>${row('sample-exam', 'Sample Examination, 2030', '03/2030', '11 April, 2030', '24 December, 2029')}${row('cisf-ldce', 'CISF LDCE-2030', '-', '14 March, 2030', '-')}</table>`);
  expect(exams[0]).toMatchObject({ slug: 'sample-exam', noticeNo: '03/2030', departmental: false });
  expect(exams[0].closesAt?.toISOString()).toBe('2029-12-24T18:29:00.000Z');
  expect(exams[1]).toMatchObject({ noticeNo: null, closesAt: null, departmental: true });
});

describe('link check', () => {
  it.each(['https://www.upsc.gov.in/x', 'https://upsconline.nic.in/', 'ssc.gov.in', 'https://ibps.in/a.pdf'])('official: %s', (u) => expect(checkLink(u).official).toBe(true));
  it.each(['https://upsc.gov.in.evil.com/', 'https://upscgov.in/', 'https://gov.in@evil.com/', 'https://sarkari-jobs.example/', 'javascript:alert(1)', 'not a link'])('not official: %s', (u) => expect(checkLink(u).official).toBe(false));
});
