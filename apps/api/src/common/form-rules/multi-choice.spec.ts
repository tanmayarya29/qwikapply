import { describe, expect, it } from 'vitest';
import { asksForSeveral, choiceLimit, matchChoices } from './multi-choice';

describe('questions with several choices', () => {
  it.each([
    ['Please select up to 2 ethnicities that you most closely identify with.', 2],
    ['Choose a maximum of three', 3],
    ['Do you have up to 5 years of experience?', null],
    ['Can you travel up to 25% of the time?', null],
  ])('limit of "%s"', (label, limit) => expect(choiceLimit(label)).toBe(limit));

  it.each([
    ['Language Skill(s) (Check all that apply)', true],
    ['Which of the following have you used? Select all that apply.', true],
    ['Select an option', false],
    ['Which office do you prefer?', false],
  ])('several in "%s"', (label, yes) => expect(asksForSeveral(label)).toBe(yes));

  it('fits several saved choices only where the form takes several and has each one', () => {
    expect(matchChoices('Go\nRuby', ['Go', 'Java', 'Ruby'], true)).toBe('Go\nRuby');
    expect(matchChoices('Go\nRuby', ['Go', 'Java', 'Ruby'])).toBeNull();
    expect(matchChoices('Go\nRuby', ['Go', 'Java'], true)).toBeNull();
    expect(matchChoices('Go', ['Go', 'Java'])).toBe('Go');
  });
});
