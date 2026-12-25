import { describe, expect, it } from 'vitest';
import { isRemote, reach } from './remote-reach';
import { readSponsorship } from './sponsorship';

const uk = new Set(['united kingdom']);

describe('readSponsorship (sentences from real posts)', () => {
  it.each([
    'Visa sponsorship: We do sponsor visas! However, we aren’t able to successfully sponsor visas for every role and every candidate.',
    '✈️ Relocation support and visa sponsorship where applicable',
    '✅ We can sponsor visas for the UK (not Spain)',
    'If you do not have a visa, we will sponsor your visa.',
    'Paid relocation support and visa sponsorship are available for the successful candidate.',
  ])('offered: %s', (text) => expect(readSponsorship(text)?.says).toBe('offered'));

  it.each([
    'Unfortunately, we are unable to provide visa sponsorship for this role.',
    'Visa sponsorship is not offered for this role.The base salary range is below.',
    'You must be work authorized without the need for new visa sponsorship.',
    'Sponsorship Applicants must have the legal right to work in the UK.',
    'We will be prioritising applicants who have a current right to work here, and do not require our sponsorship of a visa.',
    'Valid work authorisation (candidates needing visa sponsorship or currently living abroad will not be considered)',
    'Acme does not anticipate providing sponsorship for employment visa status.',
  ])('unlikely: %s', (text) => expect(readSponsorship(text)?.says).toBe('unlikely'));

  it.each([
    'Expert at mobilizing VP/Director-level and executive sponsorship.',
    'Comply with export laws without sponsorship for an export license.',
    'Work with customers such as Shopify and Visa and Mastercard.',
    'Will you now or in the future require visa sponsorship?',
    'We can support transfers of existing visa sponsorship.',
    'Great pay and good coffee.',
  ])('says nothing: %s', (text) => expect(readSponsorship(text)).toBeNull());

  it('tells help with moving apart from a visa', () => {
    expect(readSponsorship('We offer relocation assistance to new employees.')?.says).toBe('relocation');
    expect(readSponsorship('Relocation assistance is not available.')).toBeNull();
  });

  it('ignores sentences about other countries than the job’s', () => {
    const text = 'We can sponsor visas to Germany; for any other country, you need to have existing right to work.';
    expect(readSponsorship(text, new Set(['germany']))?.says).toBe('offered');
    expect(readSponsorship(text, uk)).toBeNull();
    expect(readSponsorship('We are unable to sponsor new H-1B visas.', uk)).toBeNull();
  });

  it('keeps the sentence, cut short when it is a whole benefits list', () => {
    expect(readSponsorship('Hello there. ✅ We can sponsor your visa. Bye.')?.quote).toBe('✅ We can sponsor your visa.');
    const long = readSponsorship(`${'Free lunch and gym '.repeat(60)}and visa sponsorship for you ${'and your family '.repeat(60)}`)!;
    expect(long.quote.length).toBeLessThanOrEqual(302);
    expect(long.quote).toContain('visa sponsorship for you');
  });
});

describe('isRemote', () => {
  it('reads "Global" and "Distributed" in the location, not in the title', () => {
    expect(isRemote({ title: 'Infrastructure Engineer', location: 'Global' })).toBe(true);
    expect(isRemote({ title: 'Dev', location: 'Distributed; Hybrid' })).toBe(true);
    expect(isRemote({ title: 'Distributed Systems Engineer', location: 'Hybrid, Austin, US' })).toBe(false);
    expect(isRemote({ title: 'Global Payments Engineer', location: 'Global Business Park, Gurugram' })).toBe(false);
  });
});

describe('reach', () => {
  it('takes "Global" as worldwide unless the post limits it', () => {
    expect(reach({ title: 'Dev', location: 'Global' })).toEqual(['worldwide']);
    expect(reach({ title: 'Dev', location: 'Global', description: 'You must be based in Germany.' })).toEqual(['germany']);
    expect(reach({ title: 'Dev', location: 'Remote, LATAM' })).toContain('brazil');
  });

  it('reads countries from the location first', () => {
    expect(reach({ title: 'Dev', location: 'Remote, India, Singapore' })).toEqual(['india', 'singapore']);
    expect(reach({ title: 'Dev', location: 'Home based - Worldwide' })).toEqual(['worldwide']);
    expect(reach({ title: 'Dev', location: 'Remote' })).toEqual([]);
  });

  it('uses the post when a remote location names no country', () => {
    const description = 'You must be based in the United States. We also have an office in Berlin.';
    expect(reach({ title: 'Dev', location: 'Remote', description })).toEqual(['united states']);
    expect(reach({ title: 'Dev', location: 'Remote, Worldwide', description })).toEqual(['united states']);
    expect(reach({ title: 'Dev', location: 'Hybrid', description })).toEqual([]);
  });

  it('goes by words, and respects "not remote"', () => {
    expect(isRemote({ title: 'Dev (Remote)', location: 'Berlin' })).toBe(true);
    expect(isRemote({ title: 'Dev', location: 'Berlin, not remote' })).toBe(false);
  });
});
