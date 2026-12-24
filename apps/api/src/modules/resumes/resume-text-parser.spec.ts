import { describe, expect, it } from 'vitest';
import { parseResumeText } from './resume-text-parser';

const ONE_LINE = `Asha Verma
asha.verma@example.com | +91 90000 00000 | Pune, India | github.com/example-asha
Summary
Backend engineer with 4 years of experience building Python
and Node.js services.
Experience
Software Engineer, Example Payments Pvt Ltd, Jan 2023 - Present
Built a ledger service in Python and PostgreSQL that handles 2,000 requests per second.
Cut p95 latency by 35% by adding Redis caching.
Associate Engineer, Sample Logistics, Jul 2021 - Dec 2022
Wrote Node.js APIs for shipment tracking and deployed them with Docker on AWS.
Education
B.Tech, Computer Science, Example Institute of Technology, 2021
Skills
Python, Node.js, TypeScript, PostgreSQL, Redis, Docker, AWS`;

const TWO_LINE = `OMAR HADDAD
Dubai, UAE • omar@example.org • https://omar.example.org
WORK EXPERIENCE
Example Bank | Dubai
Senior Backend Developer | 03/2020 – Present
• Led the move of payment APIs to Kubernetes
• Cut release time from 2 days to 3 hours
Sample Retail
Java Developer 2016 - 2020
- Maintained order services in Java and Spring
TECHNICAL SKILLS:
Languages: Java, Kotlin, SQL
Cloud: AWS, Kubernetes
EDUCATION
Example University
Bachelor of Science in Computer Science
2012 - 2016
CGPA: 8.4/10`;

describe('parseResumeText', () => {
  it('reads contact details, summary, jobs, education and skills from a one-line-per-job resume', () => {
    const r = parseResumeText(ONE_LINE);
    expect(r.personalInfo).toMatchObject({ name: 'Asha Verma', email: 'asha.verma@example.com', phone: '+91 90000 00000', location: 'Pune, India', github: 'github.com/example-asha' });
    expect(r.summary).toBe('Backend engineer with 4 years of experience building Python and Node.js services.');
    expect(r.experience).toHaveLength(2);
    expect(r.experience[0]).toMatchObject({ role: 'Software Engineer', company: 'Example Payments Pvt Ltd', startDate: 'Jan 2023', endDate: 'Present' });
    expect(r.experience[0].bullets).toEqual(['Built a ledger service in Python and PostgreSQL that handles 2,000 requests per second.', 'Cut p95 latency by 35% by adding Redis caching.']);
    expect(r.experience[1]).toMatchObject({ role: 'Associate Engineer', company: 'Sample Logistics', endDate: 'Dec 2022' });
    expect(r.education).toEqual([{ institution: 'Example Institute of Technology', degree: 'B.Tech', field: 'Computer Science', startDate: '', endDate: '2021', gpa: '' }]);
    expect(r.skills).toEqual(['Python', 'Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'Docker', 'AWS']);
  });

  it('reads company and role on separate lines, bullets, and labelled skills', () => {
    const r = parseResumeText(TWO_LINE);
    expect(r.personalInfo).toMatchObject({ name: 'OMAR HADDAD', location: 'Dubai, UAE', website: 'https://omar.example.org' });
    expect(r.experience).toHaveLength(2);
    expect(r.experience[0]).toMatchObject({ company: 'Example Bank', role: 'Senior Backend Developer', startDate: '03/2020', endDate: 'Present' });
    expect(r.experience[0].bullets).toHaveLength(2);
    expect(r.experience[1]).toMatchObject({ company: 'Sample Retail', role: 'Java Developer', startDate: '2016', endDate: '2020' });
    expect(r.skills).toEqual(['Java', 'Kotlin', 'SQL', 'AWS', 'Kubernetes']);
    expect(r.education).toEqual([{ institution: 'Example University', degree: 'Bachelor of Science', field: 'Computer Science', startDate: '2012', endDate: '2016', gpa: '8.4/10' }]);
  });

  it('leaves out what it cannot read instead of guessing', () => {
    for (const text of ['', '   \n\n', 'just one sentence about nothing in particular.', '12345\n@@@@\n|||']) {
      const r = parseResumeText(text);
      expect(r.experience).toEqual([]);
      expect(r.education).toEqual([]);
      expect(r.skills).toEqual([]);
      expect(r.personalInfo.email).toBe('');
    }
    expect(parseResumeText('Curriculum Vitae\nSkills\nGo').personalInfo.name).toBe('');
  });

  it('never puts text in a field that is not in the resume', () => {
    for (const src of [ONE_LINE, TWO_LINE]) {
      const flat = src.replace(/\s+/g, ' ');
      const walk = (v: unknown): void => {
        if (typeof v === 'string') { for (const part of v.split(', ')) if (part) expect(flat).toContain(part); }
        else if (v && typeof v === 'object') Object.values(v).forEach(walk);
      };
      walk(parseResumeText(src));
    }
  });

  it.each(['Relevant Courses & Certifications', 'CERTIFICATIONS', 'Achievements and Certifications', 'Courses & Certifications:'])('reads certifications under "%s"', (heading) => {
    const r = parseResumeText(`Kiran Deshmukh\nSkills\nGo\n${heading}\n• Example Cloud Associate – Example Academy, 2023\n• Sample Security Course`);
    expect(r.certifications).toEqual([{ name: 'Example Cloud Associate', issuer: 'Example Academy', date: '2023' }, { name: 'Sample Security Course', issuer: '', date: '' }]);
    expect(r.skills).toEqual(['Go']);
  });
});
