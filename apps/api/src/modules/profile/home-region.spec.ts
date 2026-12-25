import { describe, expect, it } from 'vitest';
import { homeRegion } from './home-region';

const STATES = ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Nevada', 'Texas', 'Utah', 'Washington'];
const f = (label: string, options: string[]) => ({ key: 'state', label, fieldType: 'select' as const, options, required: true });

describe('homeRegion', () => {
  it('finds the choice for living elsewhere', () => {
    expect(homeRegion(f('What U.S State do you currently reside in?', [...STATES, 'N/A - I do not reside in the above states']), 'India')).toBe('N/A - I do not reside in the above states');
    expect(homeRegion(f('Please select your current province of residence.', ['Alberta', 'British Columbia', 'Manitoba', 'Ontario', 'Quebec', 'Saskatchewan', 'Yukon', 'Nova Scotia', 'Not in Canada']), 'India')).toBe('Not in Canada');
  });
  it('says so when no choice is true', () => {
    expect(homeRegion(f('Which state or province do you currently live in?', STATES.map((s) => `(US) ${s}`)), 'India')).toBeNull();
  });
  it('leaves everything else alone', () => {
    expect(homeRegion(f('Which state do you live in?', STATES), 'United States')).toBeUndefined();
    expect(homeRegion(f('Which state do you live in?', STATES), null)).toBeUndefined();
    expect(homeRegion(f('Which state do you live in?', ['Karnataka', 'Kerala', 'Goa']), 'India')).toBeUndefined();
    expect(homeRegion(f('Which state would you like to work in?', STATES), 'India')).toBeUndefined();
  });
});
