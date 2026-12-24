import { describe, expect, it } from 'vitest';
import { formToStructured, moveItem, resumeFormSchema, structuredToForm } from './resume-form';
import type { StructuredResume } from './api';

const base: StructuredResume = {
  contact: { name: 'Sample Person', email: 'sample@example.com', phone: '', location: '' },
  summary: 'Engineer.',
  experience: [{ company: 'Example Corp', title: 'Engineer', location: '', start: '2020', end: 'Present', bullets: ['Built APIs', 'Ran on-call'] }],
  education: [],
  skills: ['SQL', 'TypeScript'],
  projects: [],
  certifications: [],
  links: [],
};

describe('resume form mapping', () => {
  it('round-trips through the form', () => {
    expect(formToStructured(structuredToForm(base))).toEqual(base);
  });

  it('drops blank bullets, empty entries and duplicate skills', () => {
    const f = structuredToForm(base);
    f.experience[0].bullets.push({ text: '   ' });
    f.experience.push({ company: '', title: '', location: '', start: '', end: '', bullets: [{ text: '' }] });
    f.skills = 'SQL, sql2,\nSQL ,';
    f.links = [{ label: '', url: '' }];
    const s = formToStructured(f);
    expect(s.experience).toHaveLength(1);
    expect(s.experience[0].bullets).toEqual(['Built APIs', 'Ran on-call']);
    expect(s.skills).toEqual(['SQL', 'sql2']);
    expect(s.links).toEqual([]);
  });

  it('validates email, links and lengths', () => {
    const f = structuredToForm(base);
    expect(resumeFormSchema.safeParse(f).success).toBe(true);
    expect(resumeFormSchema.safeParse({ ...f, contact: { ...f.contact, email: 'nope' } }).success).toBe(false);
    expect(resumeFormSchema.safeParse({ ...f, links: [{ label: 'Site', url: 'example.com' }] }).success).toBe(false);
    expect(resumeFormSchema.safeParse({ ...f, summary: 'x'.repeat(3001) }).success).toBe(false);
  });

  it('moveItem reorders and ignores out-of-range moves', () => {
    expect(moveItem([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
    expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
});
