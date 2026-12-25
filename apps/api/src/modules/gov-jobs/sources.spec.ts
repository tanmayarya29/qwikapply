import { describe, expect, it } from 'vitest';
import { parseAges, parseNotice, parseNumericDate } from './notice-facts';
import { parseBarc, parseIbps, parseIbpsRegistration, parseIsro, parseRrcWr, parseUppsc, postName } from './sources';

// Made-up pages in the layout each site uses (checked by hand against the live pages on 2026-12-25).
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

describe('IBPS', () => {
  const item = (code: string, name: string, post: string, from: string) =>
    `<div class="item"><a href="https://ibpsreg.ibps.in/${code}/"><h4 class="heading">${name}</h4><p class="sub-heading">${post}</p><p class="sub-heading">Registration From</p><p class="sub-heading"><strong>${from}</strong></p></a></div>`;
  it('lists what is running, names the recruiters it knows and repeats the others as written', () => {
    const list = parseIbps(`<div id="appl_list">${item('sbix30', 'SBI', 'Recruitment of Clerks', '05-Jan-30')}${item('abcd30', 'ABCDX', 'Recruitment of Officers', '24-Dec-2029')}<a href="https://evil.example/x/"><h4 class="heading">X</h4><p class="sub-heading">Y</p></a></div>`);
    expect(list.map((l) => [l.name, l.sector, l.post, iso(l.opensAt)])).toEqual([
      ['State Bank of India', 'banking', 'Recruitment of Clerks', '2030-01-04T18:30:00.000Z'],
      ['ABCDX', 'banking', 'Recruitment of Officers', '2029-12-23T18:30:00.000Z'],
    ]);
  });
  it('reads the dates on the registration page', () => {
    const page = (close: string) => `<title>T</title><noscript><meta http-equiv="Refresh" content="1"></noscript><h1>Recruitment of Clerks (Advertisement No. CR/2030/01)</h1><h2>Recruitment of Clerks (Advertisement No. CR/2030/01)</h2>
      <b>Important Events</b><b>Dates</b><p>Commencement of online registration of application</p><p>05/01/2030 08:00 AM</p><p>Closure of registration of application</p><p>${close}</p><p>Closure for editing application details</p><p>01/03/2030</p>`;
    const r = parseIbpsRegistration(page('20/01/2030'));
    expect([postName(r.title!), r.noticeNo, iso(r.opensAt), iso(r.closesAt)]).toEqual(['Clerks', 'CR/2030/01', '2030-01-05T02:30:00.000Z', '2030-01-20T18:29:00.000Z']);
    expect(iso(parseIbpsRegistration(page('20/01/2030 05:00 PM')).closesAt)).toBe('2030-01-20T11:30:00.000Z');
    expect(parseIbpsRegistration(page('to be announced')).closesAt).toBeNull(); // not the next date on the page
  });
});

it('ISRO: reads rows with and without a last date, and stays on ISRO’s site', () => {
  const row = (close: string, page: string) => `<tr><td class="location">Test Centre (TC) , Pune</td><td class="post">Recruitment to the post of Scientist</td><td class="advNo">TC:01:2030</td><td class="openDate">Sept 15,2029</td><td class="closeDate">${close}</td><td class="moreDetails"><button onclick="window.location.href='${page}';"></button></td></tr>`;
  const [a, b] = parseIsro(`<table>${row('January 09, 2030', 'TC1.html')}${row('', 'https://evil.example/')}</table>`);
  expect(a).toMatchObject({ title: 'Scientist', organisation: 'Test Centre (TC), Pune', noticeNo: 'TC:01:2030', noticeUrl: 'https://www.isro.gov.in/TC1.html' });
  expect([iso(a.opensAt), iso(a.closesAt), b.closesAt]).toEqual(['2029-09-14T18:30:00.000Z', '2030-01-09T18:29:00.000Z', null]);
  expect(b.noticeUrl).toBe('https://www.isro.gov.in/ViewAllOpportunities.html');
});

it('BARC: keeps the name of the post, not BARC’s sentence', () => {
  const row = (text: string) => `<tr><td>HRDD</td><td>${text}<b><a href="https://www.barcocesexam.in">Click Here</a> to Apply Online</b></td><td>12-Jan-2030</td><td><a href="vacancy1.pdf"></a></td></tr>`;
  const [a, b] = parseBarc(`<table><tr><th>Last Date</th></tr>${row('Schools invite graduates to apply for recruitment as Scientific Officers (Group-A post) through ABCD-2030')}${row('Something in new wording')}</table>`);
  expect(a).toMatchObject({ title: 'Scientific Officers (ABCD-2030)', noticeUrl: 'https://www.barc.gov.in/careers/vacancy1.pdf', applyUrl: 'https://www.barcocesexam.in' });
  expect(iso(a.closesAt)).toBe('2030-01-12T18:29:00.000Z');
  expect(b.title).toBe('BARC vacancy, see the notice for the post');
});

it('Western Railway: takes recent English notifications only', () => {
  const link = (text: string) => `<li><a href="/rrwc/Files/${text.length}.pdf">${text}</a></li>`;
  const html = `Railway Recruitment Cell<div class="card"><div class="card-header">Notification for Engagement of Apprentices</div></div><ul>${link('Click here to view Notification (Hindi) - Uploaded on 23/12/2029')}${link('Click here to view Notification (English) - Uploaded on 23/12/2029')}${link('Click here to view the Notification (English) - Uploaded on 01/02/2029')}${link('Scorecard - Uploaded on 23/12/2029')}</ul>`;
  expect(parseRrcWr(html, new Date('2030-01-01')).map((o) => o.title)).toEqual(['Apprentices']);
});

it('UPPSC: reads the application dates', () => {
  const span = (id: string, v: string) => `<td><span id="ctl00_GridView1_ctl02_${id}">${v}</span></td>`;
  const [o] = parseUppsc(`<table id="ctl00_GridView1"><tr>${span('Lbl_Exam_Name', 'Test Examination')}${span('Lbl_Adv_number', 'A-1/2030')}${span('Lbl_Gazette_Date', '01/01/2030')}${span('Lbl_ApplicationFormRegistration_LastDate', '02/02/2030')}<td><a href="../OuterPages/View_Advertisement.aspx?ID=1">View</a></td></tr></table>`);
  expect([o.title, iso(o.closesAt), o.noticeUrl]).toEqual(['Test Examination', '2030-02-02T18:29:00.000Z', 'https://uppsc.up.nic.in/OuterPages/View_Advertisement.aspx?ID=1']);
});

it.each([['IBPS', parseIbps], ['ISRO', parseIsro], ['BARC', parseBarc], ['UPPSC', parseUppsc], ['RRC', (h: string) => parseRrcWr(h, new Date())]] as const)('%s: a page it does not know is an error, not an empty list', (_n, parse) => {
  expect(() => parse('<html>Request blocked</html>')).toThrow();
});

describe('a notice', () => {
  const RAIL = `Notification No.RRC/XX/02/2030 Apprentice Opening Date and Time 24/12/2029 @ 11.00 hrs. Closing Date and Time 23/01/2030 @ 17.00 hrs. engagement against 6,473 slots, notified
    A. AGE CRITERIA as on 23/01/2030 (Closing date):- I. Applicants must have completed 15 years of age and must not have attained 24 years of age as on 23/01/2030. II. SC/ST Candidates: Upper age limit relaxed by 5 years. III. OBC Candidates: Upper age limit relaxed by 3 years. IV. Persons with Disabilities (PWD): Upper age limit relaxed by 10 years.
    Educational Qualification:- passed Matriculation (10th class) II. Technical Qualification:- an ITI certificate. 3.1 The application fee (non-refundable) is ₹100/-. 3.2 No fee is required to be paid by SC/ST/PwBD/Women applicants.`;
  it('gives dates, seats, ages, fee and qualification', () => {
    const f = parseNotice(RAIL);
    expect([iso(f.opensAt), iso(f.closesAt)]).toEqual(['2029-12-24T05:30:00.000Z', '2030-01-23T11:30:00.000Z']);
    expect(f).toMatchObject({
      noticeNo: 'RRC/XX/02/2030', vacancies: 6473, feeRupees: 100, feeExempt: 'SC, ST, PwBD, women', qualifications: ['ITI', '10th pass'],
      ageLimits: { limits: { UR: 24, EWS: 24, OBC: 27, SC: 29, ST: 29 }, extraForDisability: 10, minimum: 15, on: '2030-01-23', under: true },
    });
  });
  it('reads limits given by category or as a relaxation in words', () => {
    expect(parseAges('Maximum Age Limit (Age as on August 1, 2030) a) General category - 26 years, b) OBC (Non-Creamy Layer) -29 years, c) SC/ST–31 years. Minimum age Limit (Age as on August 1, 2030) – 18 years')).toEqual({
      limits: { UR: 26, EWS: 26, OBC: 29, SC: 31, ST: 31 }, extraForDisability: null, minimum: 18, on: '2030-08-01',
    });
    expect(parseAges('The age limit is 28 yrs. as on Aug. 1, 2030. Age limit is relaxable by three years for OBC-NCL and by five years for SC/ST applicants.')).toMatchObject({ limits: { UR: 28, OBC: 31, SC: 33 }, on: '2030-08-01' });
  });
  it('leaves the age empty when posts differ or a relaxation is not understood', () => {
    expect(parseAges('The age limit is 28 years. For drivers the age limit is 35 years. relaxable by three years for OBC and by five years for SC/ST')).toBeNull();
    expect(parseAges('The age limit is 28 years. Relaxation as per rules.')).toBeNull();
    expect(parseNotice('Come and work with us')).toEqual({ opensAt: null, closesAt: null, noticeNo: null, vacancies: null, ageLimits: null, qualifications: [], feeRupees: null, feeExempt: null });
  });
  it('refuses dates that do not exist', () => {
    expect(parseNumericDate('31/02/2030')).toBeNull();
    expect(iso(parseNumericDate('05/12/2029 at 11:59 PM'))).toBe('2029-12-05T18:29:00.000Z');
  });
});
