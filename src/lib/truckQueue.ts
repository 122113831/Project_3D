import { sampleRoute, type Route } from './roadGraph';

/**
 * Antrean truk: seberapa jauh sebuah truk masih boleh maju di rutenya sebelum
 * bumper depannya menyentuh BADAN truk lain (bukan sekadar titik posenya).
 *
 * Titik pose truk ada di depan (kepala traktor); badannya — traktor plus
 * chassis — menjulur TRUCK_REAR meter ke belakang. Aturan iring lama hanya
 * membandingkan titik pose truk yang SEARAH, jadi truk yang sedang membelok
 * masuk lajur layanan tidak melihat truk yang berhenti di depannya sampai
 * terlambat mengerem dan berhenti menempel di ekornya.
 */

/** Bumper depan, meter di depan titik pose. */
export const TRUCK_FRONT = 4.2;
/** Ekor chassis, meter di belakang titik pose (rig 15,2 m). */
export const TRUCK_REAR = 11;
/** Celah bumper-ke-ekor yang dijaga saat mengantre. */
export const QUEUE_GAP = 3;
/**
 * Jarak samping minimum antar garis tengah: dua setengah lebar truk (±1,25 m)
 * plus ±0,7 m — truk yang mendekat dari samping (membelok masuk lajur) tidak
 * menyentuh sisi chassis truk lain. Lajur layanan dan jalan lorong terpisah
 * ±8,7 m, jadi truk di lajur sebelah tidak ikut terhitung.
 */
const HALF_SPAN = 3.2;

export type TruckBody = { x: number; z: number; ry: number };

/**
 * Jarak (m) yang masih bisa ditempuh sepanjang `route` dari `s` sebelum
 * bumper depan masuk ke badan `o` ditambah celah antre; null kalau badan itu
 * tidak berada di jalur dalam `look` meter ke depan.
 */
export function routeGap(route: Route, s: number, o: TruckBody, look: number): number | null {
  const hx = Math.cos(o.ry);
  const hz = -Math.sin(o.ry);
  const end = route.length - s;
  for (let ds = 0; ds <= look; ds += 1) {
    const at = Math.min(ds, Math.max(0, end));
    const p = sampleRoute(route, s + at);
    const bx = p.x + Math.cos(p.ry) * TRUCK_FRONT - o.x;
    const bz = p.z - Math.sin(p.ry) * TRUCK_FRONT - o.z;
    const along = bx * hx + bz * hz;
    const side = bx * -hz + bz * hx;
    if (Math.abs(side) <= HALF_SPAN && along <= TRUCK_FRONT + QUEUE_GAP && along >= -TRUCK_REAR - QUEUE_GAP) return at;
    if (ds >= end) break;
  }
  return null;
}

/**
 * Titik berhenti antre yang LURUS: dari `s + gap` mundur sampai badan truk
 * (12 m di belakang titik pose) tidak sedang membelok. Truk yang harus menunggu
 * berhenti sejajar jalan sebelum tikungan, bukan melintang di tengah belokan.
 * Kalau tidak ada bagian lurus antara posisi sekarang dan `s + gap`, gap-nya
 * tetap.
 */
export function straightGap(route: Route, s: number, gap: number, tol = 0.08): number {
  for (let back = 0; back <= gap; back += 1) {
    const at = s + gap - back;
    const d = sampleRoute(route, at).ry - sampleRoute(route, at - 12).ry;
    if (Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) < tol) return gap - back;
  }
  return gap;
}
