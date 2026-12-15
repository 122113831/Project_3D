/**
 * Resolusi adaptif (dpr) — MURNI supaya diuji.
 *
 * frameMs yang diukur adalah median JEDA antar frame, dan jeda itu tidak
 * pernah lebih pendek dari satu refresh layar (16,7 ms di 60 Hz). Aturan lama
 * "naikkan dpr bila frame < 12 ms" karena itu mustahil terpenuhi di layar
 * 60 Hz: sekali dpr turun (mis. saat melihat seluruh terminal yang berat), ia
 * terkunci di 0,6 selamanya dan tulisan/detail tampak buram walau fps sudah
 * kembali 60. "Cukup cepat" kini = frame mengikuti refresh layar.
 *
 * Supaya tidak bolak-balik: turun butuh 2 jendela lambat, naik butuh 4
 * jendela lancar; setelah turun, naik ditahan sebentar dan dpr yang terbukti
 * terlalu berat tidak dicoba lagi selama CEILING_MS.
 */

export const DPR_MIN = 0.6;
/** Jendela lancar berturut-turut sebelum dpr dinaikkan. */
const UP_WINDOWS = 4;
const DOWN_WINDOWS = 2;
/** Setelah turun: jeda sebelum boleh naik, dan lama dpr lama dihindari. */
const HOLD_MS = 6000;
const CEILING_MS = 30000;

export type DprState = {
  dpr: number;
  streak: number;
  holdUntil: number;
  ceiling: number;
  ceilingUntil: number;
};

export const initialDpr = (dpr: number): DprState => ({ dpr, streak: 0, holdUntil: 0, ceiling: Infinity, ceilingUntil: 0 });

/**
 * Satu jendela pengukuran (±0,5 dtk). `refreshMs` = interval refresh layar
 * (jeda frame tercepat yang pernah terlihat), `max` = dpr tertinggi.
 */
export function stepDpr(s: DprState, frameMs: number, refreshMs: number, now: number, max: number): DprState {
  const slow = frameMs > Math.max(20, refreshMs * 1.25);
  const fast = frameMs <= refreshMs * 1.12;
  const want = slow ? -1 : fast ? 1 : 0;
  const streak = want === 0 ? 0 : Math.sign(s.streak) === want ? s.streak + want : want;

  if (streak <= -DOWN_WINDOWS) {
    const dpr = Math.max(DPR_MIN, s.dpr * 0.85);
    if (s.dpr - dpr <= 0.02) return { ...s, streak: 0 };
    return { dpr, streak: 0, holdUntil: now + HOLD_MS, ceiling: s.dpr, ceilingUntil: now + CEILING_MS };
  }
  if (streak >= UP_WINDOWS) {
    if (now < s.holdUntil) return { ...s, streak: 0 };
    const cap = now < s.ceilingUntil ? s.ceiling - 0.05 : Infinity;
    const dpr = Math.min(max, s.dpr * 1.1, cap);
    if (dpr - s.dpr <= 0.02) return { ...s, streak: 0 };
    return { ...s, dpr, streak: 0 };
  }
  return { ...s, streak };
}

/**
 * Jendela TANPA frame (frameloop "demand", layar diam): gambar diam tidak
 * membebani, jadi resolusinya dinaikkan bertahap supaya tulisan tajam saat
 * dibaca. Begitu kamera bergerak lagi dan ternyata berat, stepDpr menurunkannya.
 */
export function stepIdle(s: DprState, now: number, max: number): DprState {
  if (now < s.holdUntil) return s;
  const cap = now < s.ceilingUntil ? s.ceiling - 0.05 : Infinity;
  const dpr = Math.min(max, s.dpr * 1.1, cap);
  return dpr - s.dpr <= 0.02 ? s : { ...s, dpr, streak: 0 };
}
