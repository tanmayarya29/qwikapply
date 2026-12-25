import { describe, expect, it } from 'vitest';
import { reach } from '../../common/remote-reach';
import { ashbyPlaces, greenhousePlaces, placeOf } from './board-places';

const gh = (line: string, job: Parameters<typeof greenhousePlaces>[0]) => placeOf(line, greenhousePlaces(job).places);
const at = (addressCountry?: string) => ({ postalAddress: { addressCountry } });

describe('a location line without a place (as boards send it)', () => {
  it('takes the place from the Greenhouse posting field, or else the office', () => {
    expect(gh('Hybrid', { offices: [{ name: 'Remote Sweden', location: 'Örebro, Sweden' }], metadata: [{ name: 'Job Posting Location', value: ['Bengaluru, India'] }] })).toBe('Hybrid, Bengaluru, India');
    expect(gh('N/A', { offices: [{ name: 'India Locations', location: null }] })).toBe('India');
    expect(gh('na', { offices: [{ name: 'US' }], metadata: null })).toBe('US');
    expect(gh('Headquarter', { offices: [{ name: 'Berlin', location: 'Berlin, Berlin, Germany' }] })).toBe('Berlin');
  });
  it('leaves the line alone when the board does not say, or it already names a place', () => {
    expect(gh('Hybrid', { offices: [{ name: 'Hybrid', location: 'Hybrid' }] })).toBe('Hybrid');
    expect(gh('San Fernando', { offices: [{ name: 'San Fernando', location: 'San Fernando, Cádiz, Spain' }] })).toBe('San Fernando');
    expect(gh('Pune', { offices: [{ name: 'US' }] })).toBe('Pune');
    expect(gh('Remote', { offices: [{ name: 'US' }] })).toBe('Remote');
  });
  it('adds the country of an Ashby address to a town we do not know, never to "Global"', () => {
    expect(placeOf('Nantes', [], 'France')).toBe('Nantes, France');
    expect(placeOf('Global', [], 'USA')).toBe('Global');
    expect(placeOf(undefined, [])).toBeUndefined();
  });
});

describe('where a remote job is open', () => {
  const remote = (description: string, remoteFrom: string[]) => reach({ title: 'Engineer', location: 'Remote', description, remoteFrom });
  it('does not take a head office for it', () => {
    expect(ashbyPlaces({ location: 'Remote', address: at('USA') }).remoteFrom).toEqual([]);
    expect(greenhousePlaces({ offices: [{ name: 'San Francisco HQ', location: 'San Francisco, CA, United States' }] }).remoteFrom).toEqual([]);
    expect(greenhousePlaces({ offices: [{ name: 'United States of America' }, { name: 'Remote UK' }] }).remoteFrom).toEqual(['United States', 'Remote UK']);
    expect(ashbyPlaces({ location: 'Remote', address: at(), secondaryLocations: [{ location: 'Ireland', address: at('Ireland') }] }).remoteFrom).toEqual(['Ireland']);
  });
  it('puts the words of the post before the fields of the board', () => {
    expect(remote('This role is remote and can be executed globally. If you prefer, you can work from our offices in London.', ['Europe'])).toEqual(['worldwide']);
    expect(remote('This role is remote-first, so it can be executed from anywhere, with the ability to operate in GMT to GMT+4 timezones preferred.', ['Hungary'])).toEqual(['worldwide']);
    expect(remote('This role is remote-first, so it can be executed from anywhere between the US East Coast and India, with the ability to operate in European timezones.', ['Switzerland']))
      .toEqual(expect.arrayContaining(['india', 'united states', 'switzerland']));
    expect(remote('You must be based in the United States.', ['Ireland'])).toEqual(['united states']);
  });
  it('uses the board only when the post is silent, and stays empty when both are', () => {
    expect(remote('This role can be executed from New York, London or anywhere within neighboring time zones.', ['New York', 'London'])).toEqual(expect.arrayContaining(['united states', 'united kingdom']));
    expect(remote('Work from anywhere for 4 weeks a year.', [])).toEqual([]);
  });
});
