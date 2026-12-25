import { describe, expect, it } from 'vitest';
import { checkedDraft, mayDraft } from './answer-drafts';

const q = (label: string, over: any = {}) => ({ key: 'k', label, fieldType: 'textarea', required: true, ...over });
const RESUME = 'Built a deployment tool in Go that cut release time by 40%.';

describe('drafts for paragraph questions', () => {
  it.each([
    ['What is the hardest technical challenge you have faced?', true],
    ['Why do you want to join Figma?', true],
    ['What is your expected salary?', false],
    ['Do you have relatives here?', false],
  ])('%s', (label, yes) => expect(mayDraft(q(label))).toBe(yes));

  it('leaves personal questions and those tried before alone', () => {
    expect(mayDraft(q('Describe a project', { personal: true }))).toBe(false);
    const now = Date.parse('2026-01-02T00:00:00Z');
    expect(mayDraft(q('Describe a project', { draftTries: 1, draftTriedAt: '2026-01-01T20:00:00Z' }), now)).toBe(false);
    expect(mayDraft(q('Describe a project', { draftTries: 1, draftTriedAt: '2026-01-01T08:00:00Z' }), now)).toBe(true);
    expect(mayDraft(q('Describe a project', { draftTries: 3, draftTriedAt: '2025-01-01T08:00:00Z' }), now)).toBe(false);
  });

  it('keeps only what the resume shows', () => {
    const evidence = ['built a deployment tool in Go'];
    expect(checkedDraft({ draft: 'I built a deployment tool in Go and cut release time by 40%.', evidence }, RESUME)).toMatch(/^I built/);
    expect(checkedDraft({ draft: 'I cut release time by 60%.', evidence }, RESUME)).toBeNull();
    expect(checkedDraft({ draft: 'I led a team.', evidence: ['led a team of engineers'] }, RESUME)).toBeNull();
    expect(checkedDraft({ draft: 'I built it.', evidence: [] }, RESUME)).toBeNull();
    expect(checkedDraft({ draft: 'I cut release time by forty percent.', evidence }, RESUME)).toMatch(/forty/);
    expect(checkedDraft({ draft: 'I cut release time by sixty percent.', evidence }, RESUME)).toBeNull();
    expect(checkedDraft({ draft: 'Yes, I built a deployment tool in Go.', evidence }, RESUME)).toBeNull();
  });
});
