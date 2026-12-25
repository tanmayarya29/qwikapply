import { describe, expect, it } from 'vitest';
import { byteRange, fitJpeg, padJpeg, place, PRESETS, setDpi } from './gov-image';
import { ageCheck, ageText, deadline } from './gov-jobs';

const NOW = new Date('2030-01-10T06:00:00Z');
const job = { closesAt: '2030-02-03T12:30:00.000Z', opensAt: null, ageLimits: { limits: { UR: 30, SC: 35 }, extraForDisability: 10 } };
const me = { birthDate: '2000-02-03', category: 'UR' as const, disability: false };

describe('ageCheck', () => {
  it('counts the age on the last day, to the day', () => {
    expect(ageCheck(job, me)).toEqual({ ok: true, text: 'You will be 30 on the last day. The limit is 30.' });
    expect(ageCheck(job, { ...me, birthDate: '2000-02-02' })?.ok).toBe(false);
  });
  it('uses the category’s own limit, the disability relaxation, or the general limit', () => {
    const born = { ...me, birthDate: '1996-01-01' };
    expect(ageCheck(job, born)?.ok).toBe(false);
    expect(ageCheck(job, { ...born, category: 'SC' })?.ok).toBe(true);
    expect(ageCheck(job, { ...born, disability: true })?.ok).toBe(true);
    expect(ageCheck(job, { ...born, category: 'OBC' })).toMatchObject({ ok: false, text: expect.stringContaining('no OBC seats') });
  });
  it('counts on the day the notice names, and knows a youngest age and "not yet 24"', () => {
    const j = { closesAt: '2030-02-03T12:30:00.000Z', ageLimits: { limits: { UR: 24, OBC: 27 }, extraForDisability: null, minimum: 15, on: '2030-08-01', under: true } };
    expect(ageCheck(j, { ...me, birthDate: '2006-08-02' })).toMatchObject({ ok: true, text: 'You will be 23 on 1 Aug 2030. The limit is under 24.' });
    expect(ageCheck(j, { ...me, birthDate: '2006-08-01' })?.ok).toBe(false);
    expect(ageCheck(j, { ...me, birthDate: '2016-01-01' })).toMatchObject({ ok: false, text: 'You will be 14 on 1 Aug 2030. The youngest allowed is 15.' });
    expect(ageText(j)).toBe('15 or older, under 24 (OBC 27), counted on 1 Aug 2030');
    expect(ageText(job)).toBe('Up to 30 (SC 35)');
  });
  it('says nothing when it cannot tell', () => {
    expect(ageCheck({ ...job, ageLimits: null }, me)).toBeNull();
    expect(ageCheck({ ...job, ageLimits: { limits: { SC: 35 }, extraForDisability: null } }, me)).toBeNull();
    expect(ageCheck(job, { ...me, birthDate: '' })).toBeNull();
  });
});

it('describes the deadline', () => {
  const at = (closesAt: string | null, opensAt: string | null = null) => deadline({ closesAt, opensAt }, NOW).text;
  expect(at('2030-01-10T18:00:00Z')).toBe('Closes within a day');
  expect(at('2030-01-13T07:00:00Z')).toBe('3 days left');
  expect(at('2030-01-09T18:00:00Z')).toBe('Closed');
  expect(at('2030-02-09T18:00:00Z', '2030-01-13T18:30:00Z')).toBe('Opens 14 Jan 2030');
});

describe('preparing a picture', () => {
  const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xdb, 1, 2, 3, 0xff, 0xd9]);
  const encoder = (full: number) => async (q: number) => { const b = new Uint8Array(Math.round(full * q)); b.set(jfif.subarray(0, 20)); return b; };

  it.each(PRESETS.map((p) => [p.id, p] as const))('%s lands inside its limits from any size', async (_id, p) => {
    const range = byteRange(p);
    for (const full of [3_000, 30_000, 250_000]) {
      const out = await fitJpeg(encoder(full), range).catch((e: Error) => e);
      if (out instanceof Error) expect(full * 0.3).toBeGreaterThan(range.max);
      else {
        expect(out.length).toBeGreaterThanOrEqual(range.min);
        expect(out.length).toBeLessThanOrEqual(range.max);
      }
    }
  });
  it('pads with a comment that leaves the picture’s own bytes alone', () => {
    const out = padJpeg(jfif, 70_000);
    expect(out.length).toBeGreaterThanOrEqual(jfif.length + 70_000);
    expect([...out.subarray(0, 20)]).toEqual([...jfif.subarray(0, 20)]);
    expect([...out.subarray(-7)]).toEqual([...jfif.subarray(-7)]);
    let i = 20; // walk the segments: each length must lead to the next marker
    while (out[i + 1] === 0xfe) i += 2 + ((out[i + 2] << 8) | out[i + 3]);
    expect([out[i], out[i + 1]]).toEqual([0xff, 0xdb]);
  });
  it('writes 200 dots per inch', () => expect([...setDpi(jfif, 200).subarray(13, 18)]).toEqual([1, 0, 200, 0, 200]));
  it('fills the frame with a photo, and keeps the whole signature', () => {
    const wide = { width: 1000, height: 500 };
    const frame = { width: 200, height: 200 };
    expect(place(wide, frame, { zoom: 1, x: 1, y: 0 }, true)).toMatchObject({ x: 0, y: 0, width: 400, height: 200 });
    expect(place(wide, frame, { zoom: 1, x: 0, y: 0 }, false)).toMatchObject({ x: 0, y: 50, width: 200, height: 100 });
  });
});
