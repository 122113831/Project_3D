/**
 * Zoom roda mouse yang halus — MURNI supaya diuji.
 *
 * OrbitControls (three-stdlib) melompatkan kamera 5% jarak per event roda,
 * seketika dan tanpa animasi. Dua akibatnya di terminal:
 *  - Bingkai awal terminal ±630 m (depo ±330 m), jadi satu putaran = ±31 m,
 *    dua kali lipat depo.
 *  - Saat frame tersendat (0,3–1,6 dtk terukur ketika level detail berganti),
 *    beberapa putaran menumpuk dan dieksekusi dalam SATU frame: kamera
 *    tampak meloncat jauh.
 *
 * Di sini tiap putaran hanya menambah "zoom tertunda" (log faktor jarak),
 * lalu tiap frame sebagian kecilnya dijalankan — dengan batas per frame,
 * sehingga frame yang terlambat tidak menumpahkan semuanya sekaligus.
 */

/** Langkah satu putaran di jarak dekat — sama dengan bawaan OrbitControls. */
export const NOTCH_FRACTION = 0.05;
/** Langkah satu putaran paling jauh (m): jarak jauh terminal terasa seperti depo. */
export const MAX_NOTCH_M = 20;
/** Tapi tidak lebih kecil dari ini, supaya zoom dari jauh sekali tidak lamban. */
export const MIN_NOTCH_FRACTION = 0.025;
/** Zoom tertunda paling banyak ±6 putaran: memutar roda kencang tidak "menabung". */
const MAX_PENDING = 6 * -Math.log(1 - NOTCH_FRACTION);
/**
 * Laju penyelesaian per detik: satu putaran selesai ±0,15 dtk. Laju 16 dengan
 * dt dibatasi 1/30 dtk membuat kamera masih meluncur 1,5–2,8 dtk setelah
 * roda berhenti di terminal (frame tersendat ikut memperlambat animasi).
 * Sekarang dt boleh sampai 0,1 dtk; yang mencegah loncatan adalah batas per
 * frame (≈ 1 putaran), bukan dt.
 */
const RATE = 25;
const MAX_FRAME = -Math.log(1 - NOTCH_FRACTION);
const MAX_DT = 0.1;
/** Sisa sekecil ini (±0,2% jarak) langsung dihabiskan — ekor panjang tak terasa. */
const SNAP = 0.002;

/**
 * Log faktor jarak untuk satu event roda: negatif = mendekat. Besarnya
 * mengikuti deltaY (mouse 100 per putaran; trackpad memberi banyak event
 * kecil), dibatasi 3 putaran per event.
 */
export function wheelStep(deltaY: number, deltaMode: number, dist: number): number {
  const px = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 100 : 1);
  if (px === 0) return 0;
  const notches = Math.min(3, Math.abs(px) / 100);
  const frac = Math.max(MIN_NOTCH_FRACTION, Math.min(NOTCH_FRACTION, MAX_NOTCH_M / Math.max(1, dist)));
  return Math.sign(px) * notches * -Math.log(1 - frac);
}

/** Tambahkan satu event ke zoom tertunda, dengan batas tabungan. */
export function addPending(pending: number, step: number): number {
  return Math.max(-MAX_PENDING, Math.min(MAX_PENDING, pending + step));
}

/**
 * Bagian zoom tertunda yang dijalankan di frame ini. Mengembalikan
 * [dijalankan, sisa]; sisa yang sangat kecil langsung dihabiskan.
 */
export function consumePending(pending: number, dt: number): [number, number] {
  if (pending === 0) return [0, 0];
  const k = 1 - Math.exp(-Math.min(Math.max(dt, 0), MAX_DT) * RATE);
  let apply = pending * k;
  apply = Math.sign(apply) * Math.min(Math.abs(apply), MAX_FRAME);
  const rest = pending - apply;
  if (Math.abs(rest) < SNAP) return [pending, 0];
  return [apply, rest];
}

/** Kamera paling dekat (m) ke titik di bawah kursor saat zoom. */
export const MIN_PIVOT_DIST = 12;

/**
 * Faktor skala jarak di sekitar titik di bawah kursor (pivot), setelah
 * dibatasi: kamera tidak lebih dekat dari MIN_PIVOT_DIST ke pivot dan jarak
 * orbitnya tetap di antara minOrbit dan maxOrbit. Kamera DAN sasaran orbit sama-sama
 * diskalakan terhadap pivot, jadi titik yang ditunjuk tetap di bawah kursor
 * dan tidak bisa terlewati.
 */
export function pivotFactor(camToPivot: number, orbit: number, f: number, minOrbit: number, maxOrbit: number): number {
  // Jarak orbit juga dijaga di atas minOrbit: kalau tidak, OrbitControls
  // menjepitnya dan kamera tersentak mundur.
  if (f < 1) return Math.min(1, Math.max(f, MIN_PIVOT_DIST / Math.max(camToPivot, 1e-6), minOrbit / Math.max(orbit, 1e-6)));
  return Math.max(1, Math.min(f, maxOrbit / Math.max(orbit, 1e-6)));
}
