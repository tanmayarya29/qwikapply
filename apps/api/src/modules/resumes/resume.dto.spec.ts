import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { StructuredResumeDto } from './dto/resume.dto';

const valid = () => ({
  contact: { name: 'Sample Person', email: 'sample@example.com', phone: '', location: '' },
  summary: '',
  experience: [{ company: 'Example Corp', title: 'Engineer', location: '', start: '2020', end: 'Present', bullets: ['Built things'] }],
  education: [{ school: 'Test University', degree: 'BSc', field: '', start: '', end: '', gpa: '' }],
  skills: ['SQL'],
  projects: [],
  certifications: [{ name: 'Sample Cert', issuer: '', date: '' }],
  links: [{ label: 'GitHub', url: 'https://example.com/sample' }],
});

const errors = (body: unknown) => validate(plainToInstance(StructuredResumeDto, body), { whitelist: true, forbidNonWhitelisted: true });

describe('StructuredResumeDto', () => {
  it('accepts a complete document', async () => {
    expect(await errors(valid())).toEqual([]);
  });

  it('rejects missing sections, wrong types and unknown fields', async () => {
    const { skills: _s, ...noSkills } = valid();
    expect((await errors(noSkills)).length).toBeGreaterThan(0);
    expect((await errors({ ...valid(), skills: 'SQL' })).length).toBeGreaterThan(0);
    expect((await errors({ ...valid(), isAdmin: true })).length).toBeGreaterThan(0);
  });

  it('validates nested entries', async () => {
    const bad = valid();
    (bad.experience[0] as any).bullets = [42];
    expect((await errors(bad)).length).toBeGreaterThan(0);
    const bad2 = valid();
    (bad2.experience[0] as any).company = 'x'.repeat(201);
    expect((await errors(bad2)).length).toBeGreaterThan(0);
  });

  it('caps list sizes', async () => {
    const big = valid();
    big.experience = Array.from({ length: 51 }, () => big.experience[0]);
    expect((await errors(big)).length).toBeGreaterThan(0);
  });
});
