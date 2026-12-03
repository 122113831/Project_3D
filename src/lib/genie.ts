/**
 * Efek "genie" (seperti jendela macOS yang diminimalkan ke dock), dibalik:
 * panel mengalir keluar dari satu titik di layar — titik kontainer diklik —
 * dengan leher menyempit di sisi titik itu, lalu terbuka penuh. Saat ditutup
 * diputar mundur, panel tersedot kembali ke titik yang sama.
 *
 * Murni (tanpa DOM) supaya bisa diuji: menghasilkan transform + clip-path +
 * opacity untuk satu nilai kemajuan. Isi panel tidak dibengkokkan per piksel
 * (panelnya memuat kanvas WebGL); yang dibentuk siluetnya (clip-path dengan
 * sisi melengkung) dan isinya dipadatkan arah vertikal (scaleY) menuju titik.
 */

export type GenieFrame = { transform: string; clipPath: string; opacity: number };

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);

/** Bingkai akhir: panel utuh, tanpa transform / pemotongan. */
export const GENIE_OPEN: GenieFrame = { transform: 'none', clipPath: 'none', opacity: 1 };

/**
 * @param s   kemajuan 0 (tertutup, di titik) … 1 (terbuka penuh)
 * @param w   lebar panel (px)
 * @param h   tinggi panel (px)
 * @param px  titik asal, x relatif kiri panel saat terbuka (px)
 * @param py  titik asal, y relatif atas panel saat terbuka (px)
 */
export function genieFrame(s: number, w: number, h: number, px: number, py: number, steps = 18): GenieFrame {
  if (s >= 1) return GENIE_OPEN;
  // Leher mengarah ke tepi panel yang paling dekat dengan titik (atas/bawah).
  const towardBottom = py >= h / 2;
  // Sumbu d: 0 = tepi jauh panel terbuka, h = tepi dekat; dP = letak titik.
  const dP = towardBottom ? py : h - py;
  // Tepi jauh berangkat lebih dulu, tepi dekat menyusul — itu yang membuat
  // bentuk corong: ujung lebar di depan, leher masih tertahan di titik.
  const far = dP + (0 - dP) * easeOut(s / 0.72);
  const near = dP + (h - dP) * easeOut((s - 0.28) / 0.72);
  const sy = Math.max(near - far, 0.5) / h;
  // Kekuatan leher: penuh di awal, hilang saat panel hampir terbuka.
  const k = 1 - smooth((s - 0.15) / 0.85);
  const neck = Math.max(w * 0.08, 24);
  const cx = Math.min(w - neck / 2, Math.max(neck / 2, px));
  const reach = dP - far;

  const left: string[] = [];
  const right: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const yl = (h * i) / steps; // baris panel di sumbu d (sebelum transform)
    const dv = far + sy * yl; // letaknya di layar, sumbu d
    const u = Math.abs(reach) < 0.5 ? 1 : clamp01((dv - far) / reach);
    const b = k * smooth(u);
    const xl = b * (cx - neck / 2);
    const xr = w + b * (cx + neck / 2 - w);
    const y = towardBottom ? yl : h - yl;
    left.push(`${xl.toFixed(1)}px ${y.toFixed(1)}px`);
    right.push(`${xr.toFixed(1)}px ${y.toFixed(1)}px`);
  }
  const clipPath = `polygon(${[...left, ...right.reverse()].join(',')})`;
  // transform-origin 0 0: layar_y = ty + sy * y_panel.
  const ty = towardBottom ? far : h - far - sy * h;
  return {
    transform: `translateY(${ty.toFixed(2)}px) scaleY(${sy.toFixed(4)})`,
    clipPath,
    opacity: clamp01(s / 0.18),
  };
}

/* ---- titik klik terakhir ---- */

let last = { x: 0, y: 0, t: -Infinity };
let tracking = false;

/** Mulai mencatat posisi pointer terakhir (sekali, di klien). */
export function trackPointer() {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  window.addEventListener(
    'pointerdown',
    (e) => {
      last = { x: e.clientX, y: e.clientY, t: performance.now() };
    },
    { capture: true, passive: true },
  );
}

/**
 * Titik asal animasi di layar: klik terakhir kalau baru saja terjadi (klik
 * kontainer di lapangan), kalau tidak tengah bawah layar — tempat dok dan
 * kotak pencarian, jalur lain untuk membuka detail.
 */
export function genieOrigin(maxAgeMs = 1500): { x: number; y: number } {
  if (performance.now() - last.t <= maxAgeMs) return { x: last.x, y: last.y };
  return { x: window.innerWidth / 2, y: window.innerHeight - 40 };
}
