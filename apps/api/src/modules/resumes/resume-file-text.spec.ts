import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { readDocx, readPdf, Run, tidy, toLines } from './resume-file-text';
import { parseResumeText } from './resume-text-parser';

// Made-up people and companies throughout.
const file = (name: string) => readFileSync(join(__dirname, '__fixtures__', name));

describe('reading resume files', () => {
  it('finds the addresses hidden behind "LinkedIn", "GitHub" and "Portfolio" in a PDF', async () => {
    const read = await readPdf(file('hidden-links.pdf'));
    expect(read.text).not.toContain('linkedin.com');
    const r = parseResumeText(read.text, read);
    expect(r.personalInfo).toEqual({
      name: 'Kiran Deshmukh', email: 'kiran.d@example.com', phone: '+91-90000-00000', location: 'Bengaluru, India',
      linkedin: 'https://www.linkedin.com/in/kiran-example-1a2b3', github: 'https://github.com/kiran-example', website: 'https://kiran.example.org/',
    });
    expect(r.experience.map((e) => [e.role, e.company, e.location, e.startDate, e.endDate])).toEqual([
      ['Software Engineer II', 'Example Payments', 'Bengaluru, India', 'Jan 2023', 'Present'],
      ['Software Engineer', 'Sample Logistics Pvt. Ltd.', 'Pune, India', 'July 2020', 'Dec 2022'],
    ]);
    expect(r.skills).toContain('AWS (EC2, S3)');
    expect(r.projects[0].name).toBe('Queue Viewer');
  });

  it('reads the columns of a two-column PDF one after the other', async () => {
    const read = await readPdf(file('two-columns.pdf'));
    const r = parseResumeText(read.text, read);
    expect(r.personalInfo).toMatchObject({ name: 'KIRAN DESHMUKH', location: 'Hyderabad, Telangana, India', linkedin: 'linkedin.com/in/kiran-example', github: 'github.com/kiran-example' });
    expect(r.experience.map((e) => [e.role, e.company])).toEqual([['Senior Software Engineer', 'Example Bank'], ['Software Engineer', 'Sample Retail']]);
    expect(r.skills).toEqual(['Java', 'Spring Boot', 'Kafka', 'MySQL']);
    expect(r.education[0]).toMatchObject({ institution: 'Example University', degree: 'B.Tech', field: 'Information Technology' });
  });

  it('reads a Word file with labelled fields and a table of degrees', async () => {
    const r = parseResumeText((await readDocx(file('labelled.docx'))).text);
    expect(r.personalInfo).toMatchObject({ name: 'Kiran Deshmukh', phone: '+91 9000000000', location: 'Pune' });
    expect(r.experience[0]).toMatchObject({ company: 'Example Infotech Ltd', role: 'Associate Software Engineer', startDate: 'June 2021' });
    expect(r.education.map((e) => [e.institution, e.degree, e.gpa])).toEqual([['Example College of Engineering', 'B.E.', '78%'], ['Example Junior College', 'HSC', '82%']]);
  });

  it('keeps a right-aligned date on the line of its job', () => {
    const run = (str: string, x: number, y: number): Run => ({ str, x, y, w: str.length * 5, h: 10 });
    expect(toLines([run('Jan 2023', 450, 700), run('Engineer', 40, 700), run('Acme', 40, 686)])).toEqual(['Engineer\tJan 2023', 'Acme']);
  });

  it('repairs ligatures, icon letters and spaced-out headings', () => {
    expect(tidy('S K I L L S\n\uf0e0 e\ufb03cient\u00a0work')).toBe('SKILLS\nefficient work');
  });
});
