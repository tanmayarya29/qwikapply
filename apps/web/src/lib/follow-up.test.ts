import { describe, expect, it } from 'vitest';
import { buildMailto } from './follow-up';

describe('buildMailto', () => {
  it('encodes subject and body without a recipient', () => {
    const url = buildMailto('Following up: Eng & Ops', 'Hi there,\nThanks 100% & regards?');
    expect(url.startsWith('mailto:?subject=')).toBe(true);
    expect(url).toContain('subject=Following%20up%3A%20Eng%20%26%20Ops');
    expect(url).toContain('body=Hi%20there%2C%0AThanks%20100%25%20%26%20regards%3F');
    expect(url).not.toContain('+');
  });
});
