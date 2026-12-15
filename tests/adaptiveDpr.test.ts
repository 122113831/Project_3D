import { describe, expect, it } from 'vitest';
import { DPR_MIN, initialDpr, stepDpr, stepIdle, type DprState } from '@/lib/adaptiveDpr';

const run = (s: DprState, frames: number[], t0 = 0, refresh = 16.7, max = 1.5) => {
  let st = s;
  frames.forEach((ms, i) => (st = stepDpr(st, ms, refresh, t0 + i * 500, max)));
  return st;
};

describe('resolusi adaptif', () => {
  it('turun setelah dua jendela lambat', () => {
    expect(run(initialDpr(1.5), [30, 30]).dpr).toBeCloseTo(1.275);
  });

  it('NAIK lagi di layar 60 Hz begitu frame kembali mengikuti refresh (16,7 ms) — dulu terkunci di 0,6', () => {
    let s = run(initialDpr(1.5), Array(40).fill(40));
    expect(s.dpr).toBe(DPR_MIN);
    // Pemandangan berat selesai: 60 fps stabil selama 2 menit.
    s = run(s, Array(240).fill(16.7), 20000);
    expect(s.dpr).toBeCloseTo(1.5);
  });

  it('tidak naik selama masih di antara refresh dan ambang lambat', () => {
    expect(run(initialDpr(1), Array(20).fill(19)).dpr).toBe(1);
  });

  it('dpr yang baru terbukti terlalu berat tidak langsung dicoba lagi', () => {
    let s = run(initialDpr(1.2), [30, 30]); // 1,2 → 1,02, plafon 1,2
    s = run(s, Array(12).fill(16.7), 7000);
    expect(s.dpr).toBeLessThan(1.2 - 0.04);
  });

  it('layar 144 Hz: 16,7 ms bukan "lancar"', () => {
    expect(run(initialDpr(1), Array(10).fill(16.7), 0, 6.9).dpr).toBe(1);
  });
});

describe('layar diam', () => {
  it('resolusi naik bertahap sampai maksimum saat tidak ada frame', () => {
    let s: DprState = { ...initialDpr(0.6) };
    for (let i = 0; i < 20; i++) s = stepIdle(s, 100000 + i * 500, 1.5);
    expect(s.dpr).toBeCloseTo(1.5);
  });

  it('tidak naik tepat setelah diturunkan', () => {
    const s = stepDpr(stepDpr(initialDpr(1.2), 30, 16.7, 0, 1.5), 30, 16.7, 500, 1.5);
    expect(stepIdle(s, 1000, 1.5).dpr).toBe(s.dpr);
  });
});
