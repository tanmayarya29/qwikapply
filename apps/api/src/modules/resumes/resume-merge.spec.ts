import { describe, expect, it } from 'vitest';
import { keepEdits, mergeAiResult } from './resume-merge';
import { parseResumeText } from './resume-text-parser';

const TEXT = 'Kiran Deshmukh\nkiran@example.com | Pune, India | LinkedIn\nSkills\nGo, SQL';
const LINKS = [{ url: 'https://www.linkedin.com/in/kiran-example', text: 'LinkedIn', top: true }];
const rules = parseResumeText(TEXT, { links: LINKS });

describe('mergeAiResult', () => {
  it('drops contact details that are not in the resume and fills gaps from the rules', () => {
    const r: any = mergeAiResult({ personalInfo: { name: 'Kiran Deshmukh', email: 'invented@example.net', phone: '+1 555 0100', location: null, linkedin: 'LinkedIn', website: 'none' }, experience: [], skills: ['Go'] }, rules, TEXT, LINKS);
    expect(r.personalInfo).toEqual({ name: 'Kiran Deshmukh', email: 'kiran@example.com', phone: '', location: 'Pune, India', linkedin: 'https://www.linkedin.com/in/kiran-example', github: '', website: '' });
    expect(r.skills).toEqual(['Go']);
  });
  it('falls back to the rules when the answer is not an object', () => {
    expect((mergeAiResult('sorry', rules, TEXT, LINKS) as any).skills).toEqual(['Go', 'SQL']);
  });
});

describe('keepEdits', () => {
  it('only fills what the user left empty', () => {
    const r: any = keepEdits({ personalInfo: { name: 'Kiran D.', phone: '' }, summary: 'Mine', skills: [], _parseStatus: 'rules' }, { personalInfo: { name: 'Kiran Deshmukh', phone: '1' }, summary: 'Read', skills: ['Go'], _parseStatus: 'completed' });
    expect(r).toEqual({ personalInfo: { name: 'Kiran D.', phone: '1' }, summary: 'Mine', skills: ['Go'], _parseStatus: 'completed' });
  });
});
