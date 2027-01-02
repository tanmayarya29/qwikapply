import { describe, expect, it } from 'vitest';
import type { ResolverField } from '../profile/answer-resolver';
import { saidRecording, standingAnswer, standingKey } from './standing';

const q = (label: string, options: string[] = ['Yes', 'No']): ResolverField => ({ key: 'q', label, options, fieldType: 'radio', required: true });

describe('questions the user answers once for every employer', () => {
  it.each([
    ['Do you have any family members or personal relationships at Okta?', 'relatives'],
    ['Are you available for a 24x7 on-call rotation?', 'onCall'],
    ['Are you able to come into the office four days per week?', 'office'],
    ['Do you consent to having your interviews recorded and transcribed?', 'recording'],
    ['Do you know anyone who currently works at Okta?', 'knowsSomeone'],
    ['Do you personally know someone employed by Okta?', 'knowsSomeone'],
    ['Do you know anyone who works here, and who referred you?', null],
    ['Do you know how many employees work at Okta?', null],
    // Each asks more than ours, or the opposite.
    ['Do you object to having your interviews recorded?', null],
    ['Do you have relatives who work for the government?', null],
    ['Are you willing to work night shifts and be on call?', null],
    ['Which office would you prefer?', null],
    ['Do you need visa sponsorship to work from our office?', null],
    ['If you have relatives at Acme, who are they?', null],
  ])('%s', (label, key) => expect(standingKey(q(label))).toBe(key));

  it('never mixes agreeing to a recording with opting out of one', () => {
    const f = q('Interview recording', ['I consent to being recorded', 'I do not consent, opt me out']);
    expect(standingAnswer(f, { recording: true })).toBe('I consent to being recorded');
    expect(standingAnswer(f, { recording: false })).toBe('I do not consent, opt me out');
    expect(saidRecording('I do not consent')).toBe(false);
    expect(saidRecording('I consent')).toBe(true);
    expect(saidRecording('Maybe')).toBeNull();
  });

  it('does not claim to live somewhere because the user would move there', () => {
    expect(standingAnswer(q('Are you currently based in Chennai and able to work from our office?'), { office: true })).toBeNull();
    expect(standingAnswer(q('Are you currently based in Chennai and able to work from our office?'), { office: true }, true)).toBe('Yes');
  });

  it('asks about each company when the user has relatives somewhere', () => {
    expect(standingAnswer(q('Do any of your relatives work at Okta?'), { relatives: true })).toBeNull();
    expect(standingAnswer(q('Do any of your relatives work at Okta?'), { relatives: false })).toBe('No');
    expect(standingAnswer(q('Do you know anyone who works at Okta?'), { knowsSomeone: true })).toBeNull();
    expect(standingAnswer(q('Do you know anyone who works at Okta?'), { knowsSomeone: false })).toBe('No');
    expect(standingAnswer(q('Do you know anyone who works at Okta?'), { relatives: false })).toBeNull();
  });
});
