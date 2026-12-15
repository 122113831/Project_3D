import { describe, expect, it } from 'vitest';
import seed from '@/lib/livery-seed.json';
import { gpCodeInk, INK } from '@/lib/realisticContainer';

describe('gpCodeInk', () => {
  it('white container number on every dry/GP body, black only on a white body', () => {
    expect(gpCodeInk('#E8EAEC')).toBe(INK); // Yang Ming: putih
    expect(gpCodeInk('#C9CCCF')).toBe(INK); // OOCL: abu sangat terang
    expect(gpCodeInk('#FFFFFF')).toBe(INK);
    expect(gpCodeInk('#F2B21E')).toBe('#ffffff'); // Samudera kuning
    expect(gpCodeInk('#5BA6D0')).toBe('#ffffff'); // Maersk biru muda
    expect(gpCodeInk('#8D949C')).toBe('#ffffff'); // generik abu
  });

  it('in the livery seed only the white bodies get black numbers', () => {
    const black = (seed.liveries as { code: string; kind?: string; body: string }[])
      .filter((x) => (x.kind ?? 'GP') === 'GP' && gpCodeInk(x.body) === INK)
      .map((x) => x.code);
    expect(black.sort()).toEqual(['OOCL_GP', 'YANGMING_GP']);
  });
});
