import { describe, expect, it } from 'vitest';
import { declineTexts } from './text-messages';

const ask = (label: string, options = ['Yes', 'No'], fieldType = 'select') => declineTexts({ label, fieldType, options });

describe('text messages', () => {
  it('are declined', () => {
    expect(ask('By selecting YES, I consent to receive recruiting SMS messages from Acme at the phone number provided above.')).toBe('No');
    expect(ask('Do you allow us to provide you TEXT/SMS updates of your interview process?', ['Yes', 'No'], 'radio')).toBe('No');
    expect(ask('May we send you text messages?', ['I agree', 'I do not agree'])).toBe('I do not agree');
    expect(ask('Do you agree to receive SMS?', ['Yes', 'No'], 'checkbox')).toBe('false');
  });
  it.each([
    ['Do you want to opt out of SMS messages?', ['Yes', 'No']],
    ['I agree to the privacy policy and to receive SMS', ['Yes', 'No']],
    ['I consent to receive emails and SMS about my application', ['Yes', 'No']],
    ['I consent to receive SMS messages', ['I consent']],
    ['Have you built an SMS gateway?', ['Yes', 'No']],
  ])('%s is left alone', (label, options) => expect(ask(label, options)).toBeNull());
});
