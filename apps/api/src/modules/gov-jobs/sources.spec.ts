import { describe, expect, it } from 'vitest';
import { parseAges, parseNotice, parseNumericDate } from './notice-facts';
import { parseBarc, parseBhel, parseIbps, parseIbpsRegistration, parseIsro, noticeFor, parseRrcNwr, parseRrcSr, parseRrcWr, parseSsc, parseUppsc, postName } from './sources';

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

it('BHEL: pairs each name with its own notices, though the tags do not close', () => {
  const list = parseBhel(`<div id="openings"><h2> Current Openings</h2><table><tr><td><strong>Regular Recruitment of everyone </strong></td></tr></table>
    <a href="https://bpl.bhel.com/x.html"> Recruitment of Medical Professionals - 2030 </a>
    <a href="#"> Trainees Recruitment – 2030 </a><UL><LI><a href="et/ET Ad.pdf" >Detailed Advertisement – Engineer Trainees</a> (<a href="et/ET Hindi.pdf" >Hindi</a>)</li>
    <LI><a href="et/ST Ad.pdf" >Detailed Advertisement – Supervisor Trainees</a><LI><a href="https://forms.example/"> Apply Online </a>
    <a href="#"> Artisan Recruitment – 2030</a><UL><LI><a href="ar/AD.pdf">Detailed Advertisement</a> (<a href="ar/C.pdf">Corrigendum to Detailed AD</a>)
    <br>Advertisement for engagement of Assistant Consultants at BHEL, Haridwar (03/2030) : (<a href="static/A_Hindi.pdf">Hindi </a>) / (<a href="static/A_English.pdf">English</a>)
    <br>Engagement of Engineers for Bengaluru : (<a href="static/S.pdf">Advertisement </a>) / (<a href="static/SX.pdf">Corrigendum : Extension of last date </a>)
    <br>Hindi Translator on fixed tenure, Corporate office : (<a href="static/H.pdf">Advertisement </a>)
    <br><img src="arrow3.gif"><b>Advertisement for the post of  Clerk GR III - Corp. R&D </b>(<a href="static/R.pdf">Advt.</a> )<br/><a href="static/Employment News R.pdf">Advt. short</a></div>`);
  expect(list.map((o) => [o.title, o.pdfUrl, o.change ?? null])).toEqual([
    ['Engineer Trainees', 'https://careers.bhel.in/et/ET%20Ad.pdf', null],
    ['Supervisor Trainees', 'https://careers.bhel.in/et/ST%20Ad.pdf', null],
    ['Artisan Recruitment – 2030', 'https://careers.bhel.in/ar/AD.pdf', { url: 'https://careers.bhel.in/ar/C.pdf', extended: false }],
    ['Assistant Consultants at BHEL, Haridwar', 'https://careers.bhel.in/static/A_English.pdf', null],
    ['Engineers for Bengaluru', 'https://careers.bhel.in/static/S.pdf', { url: 'https://careers.bhel.in/static/SX.pdf', extended: true }],
    ['Hindi Translator on fixed tenure, Corporate office', 'https://careers.bhel.in/static/H.pdf', null],
    ['Clerk GR III - Corp. R&D', 'https://careers.bhel.in/static/R.pdf', null],
  ]);
  expect(() => parseBhel('<p>Moved</p>')).toThrow();
});

it('SSC: takes new public recruitment only', () => {
  const row = (id: string, headline: string, createdAt: string) => ({ id, headline, createdAt, attachments: [{ path: `uploads\\masterData\\NoticeBoards\\${id}.pdf` }] });
  const { openings, oldest } = parseSsc({ data: [
    row('a', "Addendum to the Notice of Grade 'C' Examination, 2030", '2030-01-04T09:00:00.000Z'), row('b', "Notice of Grade 'C' Stenographers Limited Departmental Competitive Examination, 2030", '2030-01-03T09:00:00.000Z'),
    row('c', 'Notice of Sub-Inspector in Delhi Police Examination, 2030.', '2030-01-02T09:00:00.000Z'), row('d', 'Sub-Inspector Examination: declaration of result', '2030-01-01T09:00:00.000Z'),
  ] });
  expect(openings.map((o) => [o.title, o.pdfUrl])).toEqual([['Sub-Inspector in Delhi Police Examination, 2030', 'https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/c.pdf']]);
  expect(iso(oldest)).toBe('2030-01-01T09:00:00.000Z');
  expect(() => parseSsc({ message: 'x' })).toThrow();
});

it('finds the recruiter’s own notice for an IBPS registration', () => {
  const page = 'https://www.rcfltd.com/hrrecruitment/recruitment-1';
  const html = `<a href="/files/Advertisement old.pdf">x</a><a href="https://ibpsreg.ibps.in/aaa/">Click</a><a href="/files/Annexure.pdf">Click</a><a href="/files/DETAILED%20ADVERTISEMENT%20A.pdf">Click</a>
    <a href="https://ibpsreg.ibps.in/bbb/">Click</a><a href="/files/Annexure2.pdf">Click</a><a href="https://ibpsreg.ibps.in/ccc/">Click</a><a href="https://evil.example/advertisement.pdf">Click</a>`;
  expect(['aaa', 'bbb', 'ccc', 'ddd'].map((c) => noticeFor(html, page, `https://ibpsreg.ibps.in/${c}/`).url)).toEqual(['https://www.rcfltd.com/files/DETAILED%20ADVERTISEMENT%20A.pdf', null, null, null]);
});

it('finds the notice on either side of the link, and posts filled by deputation', () => {
  const page = 'https://ippbonline.bank.in/web/ippb/current-openings';
  const card = (title: string, links: [string, string][]) => `<div class="card"><h4>${title}</h4><div>${links.map(([h, t]) => `<ul><li><a href="${h}"> ${t} </a></li></ul>`).join('')}</div></div>`;
  const html = `<body><main>${card('Recruitment of Managers on Deputation/Foreign Service basis', [['/d/1.pdf', 'Download Advertisement'], ['https://ibpsreg.ibps.in/aaa/', 'Apply']])}
    ${card('Recruitment of Experts on Contract', [['https://ibpsreg.ibps.in/bbb', 'Apply'], ['/d/2h.pdf', 'Download Advertisement(Hindi)'], ['/d/2.pdf', 'Download Advertisement(English)']])}</main></body>`;
  expect(noticeFor(html, page, 'https://ibpsreg.ibps.in/aaa/')).toEqual({ url: 'https://ippbonline.bank.in/d/1.pdf', departmental: true });
  expect(noticeFor(html, page, 'https://ibpsreg.ibps.in/bbb/')).toEqual({ url: 'https://ippbonline.bank.in/d/2.pdf', departmental: false });
});

it('State Bank: takes the English notice from a line that holds both languages', () => {
  const card = (n: number, code: string) => `<div id="jobLinks"><div class="card"><p>ADVERTISEMENT NO: CRPD/SCO/2026-27/${n}</p><ul>
    <li>DOWNLOAD ADVERTISEMENT(<a href="/documents/1/${n}_ADV+-+Hindi.pdf/e230-b9c?t=17">Hindi/ </a><a aria-label="Download English document" href="/documents/1/${n}_Detail_+ADV_CRPD.pdf/d805-9b1?t=18">English </a>)</li>
    <li><a href="https://ibpsreg.ibps.in/${code}/">APPLY ONLINE</a></li><li><a href="/documents/1/Corrigendum.pdf/62c3?t=19">CORRIGENDUM</a></li></ul>
    <a href="https://ibpsreg.ibps.in/${code}/">Apply Now</a></div></div>`;
  const page = 'https://sbi.bank.in/web/careers/current-openings';
  const html = `<body><main>${card(32, 'aaa')}${card(31, 'bbb')}</main></body>`;
  expect(['aaa', 'bbb'].map((c) => noticeFor(html, page, `https://ibpsreg.ibps.in/${c}/`).url)).toEqual([32, 31].map((n) => `https://sbi.bank.in/documents/1/${n}_Detail_+ADV_CRPD.pdf/d805-9b1?t=18`));
});

it('Rashtriya Chemicals: reads lettered alternatives, up to the note about universities', () => {
  const f = parseNotice('E1 Grade 10 6 1 - 2 1 - Qualification: A. CA/CMA OR B. Regular and Full Time graduation degree in commerce (B. Com) and Master Degree in Finance. All above qualification are to be from UGC. If not in the Diploma certificate, a letter is needed.');
  expect(f.qualifications).toEqual(['Master’s degree', 'Bachelor’s degree', 'CA or CMA']);
});

describe('State Bank notices', () => {
  const RELAX = 'Sl. Category Age relaxation (In years) a) Other Backward Classes (OBC) (Non-Creamy Layer) 3 b) Scheduled Castes/ Scheduled Tribes (SC/ ST) 5 c) Persons with Benchmark Disabilities (PwBD)\n- PwBD (UR/ EWS) 10 - PwBD (OBC) 13 - PwBD (SC/ ST) 15';
  const FEE = 'i. Application fees and Intimation Charges (Non-\nrefundable) is 750/- ( Seven Hundred Fifty only) for\nGeneral/EWS/OBC candidates and no fees/intimation\ncharges for SC/ ST /PwBD candidates.';
  const HEAD = 'ONLINE REGISTRATION OF APPLICATION & PAYMENT OF FEES: FROM 30.11.2029 TO 20.12.2029 Vacancies Age^ (in Years)\n(As on 31.10.2029) ProcessSC ST OBC EWS UR Total PwBD#\nVI\n';

  it('reads one post for everybody, and leaves the closing date to the list, which shows extensions', () => {
    const f = parseNotice(`(A) Age: 23-32 years ${HEAD}1 Rajbhasha\nAdhikari 3 1 5 2 10 21 1 Minimum: 23\nMaximum:32 ${RELAX} Basic qualification:\nMandatory:\n➢ Master’s degree of a recognized university in Hindi. Preferred: Diploma in translation ${FEE}`);
    expect(f).toMatchObject({
      closesAt: null, vacancies: 21, qualifications: ['Master’s degree'], feeRupees: 750, feeExempt: 'SC, ST, PwBD',
      ageLimits: { limits: { UR: 32, EWS: 32, OBC: 35, SC: 37, ST: 37 }, extraForDisability: 10, minimum: 23, on: '2029-10-31' },
    });
  });

  it('gives no age when posts differ or the relaxation is not stated', () => {
    const posts = parseNotice(`Chief Manager Min- 27\nMax-37 ${HEAD} Min Max 1. Chief Manager -- -- -- -- 02 02 01 -- 27 37 2. Manager 02 01 01 01 09 14 -- -- 26 36 Total 03 01 02 01 13 20 -- ${RELAX}`);
    expect(posts).toMatchObject({ ageLimits: null, vacancies: 20 });
    expect(parseNotice(`${HEAD} Manager (Regular) 9 4 16 6 25 60 Minimum: 25 Years Maximum: 40 Years`)).toMatchObject({ ageLimits: null, vacancies: 60 });
  });
});

it('Southern Railway: leaves out what its table says is closed', () => {
  const row = (no: string, what: string, state: string) => `<tr><td></td><td>${no}</td><td>${what}</td><td><a href="downloads/${what.slice(-6)}.pdf">Download</a></td><td>${state}</td></tr>`;
  const html = `<h2>Open Market Recruitment - Notifications</h2><table><tr><th>S.No</th><th>Notification No</th><th>Subject</th><th>Notifications</th><th>Registration</th></tr>${row('RRC-03/2030', 'Recruitment Against Cultural Quota 203031', 'Closed')}${row('RRC-04/2030', 'Recruitment Against Sports Quota 203031', 'Apply')}</table>`;
  expect(parseRrcSr(html).map((o) => [o.noticeNo, o.title, o.pdfUrl])).toEqual([['RRC-04/2030', 'Sports Quota 203031', 'https://rrcmas.in/downloads/203031.pdf']]);
  expect(() => parseRrcSr('<h2>Open Market Recruitment</h2>')).toThrow();
});

it('North Western Railway: takes the newest detailed notification of each recent recruitment', () => {
  const box = (id: number, name: string, links: string) => `<a data-toggle='collapse' href='#Advt-Id-${id}'><b>${name} <span></span></b></a><div id='Advt-Id-${id}'><ul>${links}</ul></div>`;
  const link = (file: string, on: string, text: string) => `<li><a href='https://rrcjaipur.in/storeWebFiles/${file}.PDF'><u>${on}</u> ${text}</a></li>`;
  const html = box(9, 'Level-1(CEN-09/2029)', link('a', '20-12-2029', 'Detailed notification'))
    + box(8, 'Apprentice (04/2029)', link('b', '24-12-2029', 'Important information') + link('c', '21-12-2029', 'Revised Detailed notification for Apprentices') + link('d', '01-12-2029', 'Detailed notification for Apprentices'))
    + box(7, 'Sports Quota (3/2029)', link('e', '30-06-2029', 'Click here to view detailed notification'));
  expect(parseRrcNwr(html, new Date('2030-01-01T00:00:00Z')).map((o) => [o.title, o.noticeNo, o.pdfUrl])).toEqual([['Apprentice', '04/2029', 'https://rrcjaipur.in/storeWebFiles/c.PDF']]);
});

describe('a notice', () => {
  it('reads Rashtriya Chemicals’ and the railway cells’ wording', () => {
    const f = parseNotice(`AGE, ETC., AS ON 01.12.2029 Upper Age Limit For Unreserved / EWS Category – 30 years For SC/ST Category- 35 years For OBC Category- 33 years
      Non - refundable application fee of Rs. 700/- (Rupees Seven Hundred only) SC/ST/Female category/Ex-Serviceman/PwBD candidates are NOT required to pay application fee.`);
    expect(f).toMatchObject({ ageLimits: { limits: { UR: 30, EWS: 30, OBC: 33, SC: 35, ST: 35 }, on: '2029-12-01' }, feeRupees: 700, feeExempt: 'SC, ST, women, ex-servicemen, PwBD' });
    expect(parseAges('The Upper Age Limit as on 01.02.2029 for UR/EWS category is 34 years. For SC Category – 39 years, For OBC(NCL) Category – 37 years')).toMatchObject({ limits: { UR: 34, OBC: 37, SC: 39 }, on: '2029-02-01' });
    expect(parseAges('should have completed 15 years of age and should not have completed 24 years of age as on 22.11.2029. relaxable by 05 years in case of SC/ST candidates, 3 years in case of OBC candidates.')).toMatchObject({ limits: { UR: 24, OBC: 27, SC: 29 }, minimum: 15, under: true, on: '2029-11-22' });
    const g = parseNotice('Date of start of Online Application 23.10.2029 Date and time of closing of Online Application 22.11.2029 (At 23.59 Hrs.)');
    expect([iso(g.opensAt), iso(g.closesAt)]).toEqual(['2029-10-22T18:30:00.000Z', '2029-11-22T18:29:00.000Z']);
    expect(parseNotice('no valid applications for recruitment of 5 posts in Level 5').vacancies).toBeNull(); // part of the total
    expect(iso(parseNotice('Date of closing of Online Application 20-07-2029 19-08-2029').closesAt)).toBe('2029-08-19T18:29:00.000Z');
  });

  it('reads SSC’s wording, and not its correction window', () => {
    const f = parseNotice(`Dates for submission of online applications 10.09.2029 to 30.09.2029 Last date and time for receipt of online applications 30.09.2029 (23:00 hrs) Last date and time for online fee payment 01.10.2029 (23:00 hrs) Window for correction 08.10.2029 to 10.10.2029 (23:00 hrs)
      Age Limit (as on 01.08.2029) Age limit for all posts except one is 20-25 years. Age limit for that one is 18-30 years. SC/ST 5 years OBC 3 years
      9.1 Fee payable: Rs.100/- (Rupees One Hundred only). 9.2 Women candidates and candidates belonging to Scheduled Castes (SC), Scheduled Tribes (ST) and Ex-Servicemen eligible for reservation are exempted from payment of fee.`);
    expect([iso(f.opensAt), iso(f.closesAt)]).toEqual(['2029-09-09T18:30:00.000Z', '2029-09-30T17:30:00.000Z']);
    expect(f).toMatchObject({ ageLimits: null, feeRupees: 100, feeExempt: 'women, SC, ST and eligible ex-servicemen' });
  });
  it('reads the other ways BHEL gives a last date, and not the dates beside them', () => {
    const last = (text: string) => iso(parseNotice(text).closesAt);
    expect(last('send the application through email to "x@bhel.example" so as to reach on or before 28.11.2029 (17.30 hrs). Dated:01.11.2029')).toBe('2029-11-28T12:00:00.000Z');
    expect(last('Last Date for Submission of Applications: 26.08.2029 BHEL invites')).toBe('2029-08-26T18:29:00.000Z');
    expect(last('by email with subject X on email id x@bhel.example , on or before 23.10.2029. After')).toBe('2029-10-23T18:29:00.000Z');
    expect(last('(30/10/2029 तक) x@bhel.example पर 26.12.2029 तक भेज दें।')).toBe('2029-12-26T18:29:00.000Z');
    expect(last('walk-in for Personal Interview on 14th & 15th December 2029 anytime')).toBe('2029-12-15T18:29:00.000Z');
    expect(last('walk-in for Personal Interview on 22.10. 2029 between')).toBe('2029-10-22T18:29:00.000Z');
    expect(last('Candidates must report for interviews from 08.10.2029 to 15.10.2029 as per')).toBe('2029-10-15T18:29:00.000Z');
    expect(last('Dated:27.11.2029 as on 01.11.2029, issued on or after 01.08.2029, born on or before 01.01.2005, (30/10/2029 तक)')).toBeNull();
  });
  it('reads BHEL’s two ways of giving age relaxations', () => {
    const pwd = 'by 10 years for General / - by 13 years for OBC (NCL) /- by 15 years for SC/ST.';
    const st = `27 Years (Candidates born before 01/11/2002 are not eligible to apply) • SC/ST: - by 5 years • OBC (NCL): – by 3 years • Persons with Disabilities Candidates: - ${pwd}`;
    expect(parseAges(st)).toEqual({ limits: { UR: 27, EWS: 27, OBC: 30, SC: 32, ST: 32 }, extraForDisability: 10, minimum: null, on: '2029-11-01' });
    expect(parseAges(`UPPER AGE LIMIT : 32 Years as on 01.11.2029 relaxable by: • 5 Years for SC/ST candidates • 3 Years for OBC (Non-Creamy Layer) Persons with Disabilities Candidates: - ${pwd.replace(/ \/ ?-/g, ',')}`))
      .toEqual({ limits: { UR: 32, EWS: 32, OBC: 35, SC: 37, ST: 37 }, extraForDisability: 10, minimum: null, on: '2029-11-01' });
    expect(parseAges(st.replace('to apply)', 'to apply) 29 Years for candidates having two years’ Post Graduation'))).toBeNull(); // two limits
  });

  it('reads BHEL’s wording', () => {
    const f = parseNotice(`Recruitment of 215* Supervisor Trainees Opening of On-line submission of application 25th November, 2029 at 10:00 AM Closing of On-line submission of application 28th December, 2029 at 11:45 PM Date of Examination* 27th January, 2030
      Full time regular Diploma in Engineering in the disciplines of Mechanical or Civil. UR/EWS/OBC Rs 600 Rs 400 +GST Rs 1072 SC/ST/PWD/Ex-Servicemen NIL Rs 400 +GST Rs 472`);
    expect([iso(f.opensAt), iso(f.closesAt)]).toEqual(['2029-11-25T04:30:00.000Z', '2029-12-28T18:15:00.000Z']);
    expect(f).toMatchObject({ vacancies: 215, qualifications: ['Diploma'], feeRupees: 1072, feeExempt: null, ageLimits: null });
    const g = parseNotice('Number of Vacancies : 06 (Six) Closing of online submission of applications 16.12.2029 A non-refundable processing fee of Rs 236/- is payable by UR and OBC (NCL) Candidates. SC/ST/PwD/Ex-Servicemen are exempted');
    expect(g).toMatchObject({ vacancies: 6, feeRupees: 236, feeExempt: 'SC, ST, PwD, Ex-Servicemen' });
    expect(iso(g.closesAt)).toBe('2029-12-16T18:29:00.000Z');
    expect(iso(parseNotice('The closing of online submission of applications is extended as below. Closing of online submission of applications 23.12.2029').closesAt)).toBe('2029-12-23T18:29:00.000Z');
    expect(iso(parseNotice('Last date for receipt of Application with necessary documents 04.01.2030').closesAt)).toBe('2030-01-04T18:29:00.000Z');
  });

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
