import { describe, expect, it } from 'vitest';
import type { InboxQuestion } from '../inbox/inbox.types';
import { checkedAnswer, checkedDraft, mayDraft } from './answer-drafts';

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
    const now = Date.parse('2027-02-02T00:00:00Z');
    expect(mayDraft(q('Describe a project', { draftTries: 1, draftTriedAt: '2027-02-01T20:00:00Z' }), now)).toBe(false);
    expect(mayDraft(q('Describe a project', { draftTries: 1, draftTriedAt: '2027-02-01T08:00:00Z' }), now)).toBe(true);
    expect(mayDraft(q('Describe a project', { draftTries: 3, draftTriedAt: '2027-01-20T08:00:00Z' }), now)).toBe(false);
    // Tried under older rules: starts over.
    expect(mayDraft(q('Describe a project', { draftTries: 3, draftTriedAt: '2026-12-20T08:00:00Z' }), now)).toBe(true);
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

describe('answers that go on a form unread', () => {
  const corpus = { resume: 'Built event-driven services with Kafka and PostgreSQL at Globex. Led a Kubernetes migration.', answers: 'Q: Side projects?\nA: A chess engine in Rust' };
  const q = (label: string): InboxQuestion => ({ key: 'a', label, fieldType: 'textarea', required: true });
  const check = (draft: string, label = 'Describe your experience with Kafka and JAX', job?: { title: string; company: string }) =>
    checkedAnswer({ key: 'a', draft, evidence: ['event-driven services with Kafka'] }, q(label), corpus, job);

  it('keeps what the resume and earlier answers show', () => {
    expect(check('I built event-driven services with Kafka at Globex. I also wrote a chess engine in Rust.')).toBeTruthy();
    expect(check('I built event-driven services with Kafka. I have not used JAX so far.')).toBeTruthy();
  });

  it('drops tools and employers nobody mentioned, and experience only the question names', () => {
    expect(check('I built services with Kafka and Cassandra at Globex.')).toBeNull();
    expect(check('I built event-driven services with Kafka and trained models with JAX.')).toBeNull();
    expect(check('I built event-driven services with Kafka for 7 years.')).toBeNull();
  });

  it('may name the company and the role, but claims nothing from the title', () => {
    const job = { title: 'Go Engineer', company: 'Acme' };
    expect(check('The Go Engineer role at Acme fits my work on event-driven services with Kafka.', 'Why us?', job)).toBeTruthy();
    expect(check('I built event-driven services with Kafka in Go.', 'Why us?', job)).toBeNull();
  });
});
