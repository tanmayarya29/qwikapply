import { describe, it, expect } from 'vitest';
import { renderResumeHtml } from './resume-template';
import { toStructured } from './resume-structured';

const sample = toStructured({
  personalInfo: { name: 'Sample <Person>', email: 'sample@example.com', phone: '555-0100', location: 'Springfield' },
  summary: 'Builds "reliable" systems & tools.',
  experience: [{ company: 'Example Corp', role: 'Engineer', startDate: '2020', endDate: 'Present', bullets: ['Cut p99 by 40% <fast>', 'Mentored two engineers'] }],
  education: [{ institution: 'Test University', degree: 'BSc', field: 'CS', startDate: '2015', endDate: '2019' }],
  skills: ['TypeScript', 'SQL'],
  certifications: [{ name: 'Sample Cert', issuer: 'Example Org', date: '2022' }],
});

describe('renderResumeHtml', () => {
  const html = renderResumeHtml(sample);

  it('is a single-column text document: standard headings, real text, no images or tables', () => {
    for (const h of ['Summary', 'Experience', 'Education', 'Skills', 'Certifications']) expect(html).toContain(`<h2>${h}</h2>`);
    expect(html).not.toMatch(/<(img|table|svg|canvas|script)\b/i);
    expect(html).not.toMatch(/column-count|float:|display:\s*(flex|grid)/i);
    expect(html).toContain('<li>Mentored two engineers</li>');
    expect(html).toContain('Engineer | Example Corp');
    expect(html).toContain('2020 - Present');
  });

  it('escapes every value', () => {
    expect(html).toContain('Sample &lt;Person&gt;');
    expect(html).toContain('Cut p99 by 40% &lt;fast&gt;');
    expect(html).toContain('&quot;reliable&quot; systems &amp; tools');
    expect(html).not.toContain('<Person>');
  });

  it('omits empty sections and survives an empty resume', () => {
    const empty = renderResumeHtml(toStructured({}));
    expect(empty).not.toContain('<h2>');
    expect(empty).toContain('<h1>Resume</h1>');
  });
});
