import { describe, expect, it } from 'vitest';
import { addPending, consumePending, MAX_NOTCH_M, MIN_PIVOT_DIST, pivotFactor, wheelStep } from '@/lib/smoothZoom';

/** Jarak setelah satu putaran roda yang sudah selesai dijalankan. */
const afterNotch = (dist: number, deltaY = -100) => dist * Math.exp(wheelStep(deltaY, 0, dist));

describe('langkah satu putaran', () => {
  it('jarak dekat: 5%, sama dengan bawaan (depo tidak berubah)', () => {
    expect(afterNotch(330)).toBeCloseTo(330 * 0.95, 5);
    expect(afterNotch(100)).toBeCloseTo(95, 5);
  });

  it('jarak jauh terminal: dibatasi ±20 m, bukan 31 m', () => {
    expect(630 - afterNotch(630)).toBeCloseTo(MAX_NOTCH_M, 5);
  });

  it('sangat jauh: tetap minimal 2,5% supaya tidak lamban', () => {
    expect(afterNotch(2000)).toBeCloseTo(2000 * 0.975, 5);
  });

  it('mundur simetris dan trackpad (delta kecil) memberi langkah kecil', () => {
    expect(wheelStep(100, 0, 300)).toBeCloseTo(-wheelStep(-100, 0, 300));
    expect(Math.abs(wheelStep(-10, 0, 300))).toBeCloseTo(Math.abs(wheelStep(-100, 0, 300)) / 10);
    expect(wheelStep(0, 0, 300)).toBe(0);
  });
});

describe('zoom tertunda', () => {
  it('satu putaran selesai halus dalam beberapa frame 60 fps', () => {
    let p = wheelStep(-100, 0, 630);
    const total = p;
    const steps: number[] = [];
    for (let i = 0; i < 40 && p !== 0; i++) {
      const [a, rest] = consumePending(p, 1 / 60);
      steps.push(a);
      p = rest;
    }
    expect(p).toBe(0);
    expect(steps.length).toBeGreaterThan(5);
    expect(steps.reduce((s, a) => s + a, 0)).toBeCloseTo(total, 6);
  });

  it('satu putaran selesai dalam ±0,2 dtk walau frame 100 ms', () => {
    for (const dt of [1 / 60, 0.1]) {
      let p = wheelStep(-100, 0, 330);
      let t = 0;
      while (p !== 0 && t < 5) {
        p = consumePending(p, dt)[1];
        t += dt;
      }
      expect(t).toBeLessThanOrEqual(0.25 + dt);
    }
  });

  it('frame terlambat 1 detik tidak menumpahkan semua putaran sekaligus', () => {
    let p = 0;
    for (let i = 0; i < 5; i++) p = addPending(p, wheelStep(-100, 0, 630));
    const [a] = consumePending(p, 1.0);
    // Paling banyak setara satu putaran (5%) per frame.
    expect(Math.abs(a)).toBeLessThanOrEqual(-Math.log(0.95) + 1e-9);
    expect(Math.abs(a)).toBeLessThan(Math.abs(p) / 2);
  });

  it('memutar roda kencang tidak menabung tanpa batas', () => {
    let p = 0;
    for (let i = 0; i < 100; i++) p = addPending(p, wheelStep(-100, 0, 300));
    expect(Math.abs(p)).toBeCloseTo(6 * -Math.log(0.95), 6);
  });
});

describe('zoom ke titik di bawah kursor', () => {
  it('langkah mengikuti jarak ke kontainer, bukan ke sasaran orbit', () => {
    // Sasaran orbit 330 m, kontainer di bawah kursor 120 m: 5% dari 120 m.
    const step = wheelStep(-100, 0, 120);
    expect(120 - 120 * Math.exp(step)).toBeCloseTo(6, 5);
  });

  it('mendekat terus tidak pernah melewati kontainer', () => {
    let d = 120;
    let orbit = 330;
    for (let i = 0; i < 200; i++) {
      const g = pivotFactor(d, orbit, Math.exp(wheelStep(-100, 0, d)), 14, 2400);
      d *= g;
      orbit *= g;
    }
    expect(d).toBeCloseTo(MIN_PIVOT_DIST, 5);
    expect(orbit).toBeGreaterThanOrEqual(14);
  });

  it('menjauh berhenti di jarak orbit maksimum', () => {
    expect(pivotFactor(500, 2300, 1.2, 14, 2400)).toBeCloseTo(2400 / 2300, 6);
    expect(pivotFactor(500, 2400, 1.2, 14, 2400)).toBe(1);
  });
});
