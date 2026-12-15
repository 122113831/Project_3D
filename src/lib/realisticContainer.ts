import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BOX } from './constants';
import { TARGET_LINEAR, type InstancedModel, type ModelPart } from './containerModel';
import { REAL_PAINT } from './realisticPaint';
import { BUILTIN_LOGO, FALLBACK_LIVERIES, SIDE_LAYOUT, liveryKey, type Livery } from './livery';
import { addZone, glyphTexture, MAP, MAX_ZONE_SLOTS, MAX_ZONES, SLOT_ASPECT, zoneUniforms, type CodeZone } from './containerCode';


/**
 * Kontainer GP realistis berlivery Maersk Line — duplikat BARU di samping
 * aset GLB lama (aset lama tidak diubah; pilih lewat "Kontainer realistis").
 *
 * Yang membuatnya halus dan mirip aslinya:
 *   - gelombang trapesium dinding/atap/pintu dengan tikungan DIBULATKAN
 *     (corner cutting) dan normal halus per titik profil, jadi pantulan
 *     cahayanya mengalir seperti pelat baja tekuk, bukan bidang patah;
 *   - penyok halus pada panel, supaya tidak tampak seperti cetakan sempurna;
 *   - rangka (rel, tiang, header, sill, casting) dari balok bersudut tumpul;
 *   - pintu seperti foto acuan: daun berpanel tekan horizontal, karet hitam
 *     keliling bukaan, 4 batang kunci dengan cam keeper, gagang, kotak segel,
 *     engsel blade; ventilasi di dinding samping; kantong forklift (20ft);
 *   - livery Maersk: badan abu-abu, logo bintang putih dalam kotak teal,
 *     MAERSK hitam lebar, kode MSKU dengan check digit ISO 6346 yang benar,
 *     kode ukuran-jenis, tabel berat, stiker bahaya, dan plat CSC.
 *
 * Dua varian, seperti aset GLB: `tint` (cat netral, warna line/status dari
 * instanceColor) dan `plain` (abu-abu Maersk aslinya).
 */

export { REAL_PAINT };

/** Livery bawaan kalau pemanggil tidak menyebut livery: Maersk (perilaku lama). */
const MAERSK = FALLBACK_LIVERIES.liveries.find((l) => l.code === 'MAERSK_GP')!;

/** Check digit ISO 6346 — kontainer asli selalu konsisten, jadi ini juga. */
export function isoCheckDigit(code10: string): number {
  const val = (ch: string) => {
    if (/\d/.test(ch)) return Number(ch);
    // A=10, lalu lompati kelipatan 11.
    let v = 10;
    for (let c = 65; c < ch.charCodeAt(0); c++) {
      v++;
      if (v % 11 === 0) v++;
    }
    return v;
  };
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += val(code10[i]) * 2 ** i;
  return (sum % 11) % 10;
}

export type ContainerStyle = 'real' | 'asset';

// --- profil gelombang -------------------------------------------------------

export type P = { s: number; off: number; ns: number; no: number };

/**
 * Profil gelombang trapesium sepanjang [a, b], tikungannya dibulatkan dengan
 * corner cutting, lengkap dengan normal 2D halus per titik.
 * off 0 = lembah, `depth` = puncak (paling luar).
 */
function corrugation(a: number, b: number, pitch: number, depth: number, rounds = 1): P[] {
  const n = Math.max(1, Math.round((b - a) / pitch));
  const p = (b - a) / n;
  let pts: [number, number][] = [[a, depth]];
  for (let i = 0; i < n; i++) {
    const s = a + i * p;
    pts.push([s + 0.3 * p, depth], [s + 0.47 * p, 0], [s + 0.83 * p, 0], [s + p, depth]);
  }
  // Corner cutting (Chaikin dengan potongan 0,22): flat tetap lebar, tikungan membulat.
  const cut = 0.22;
  for (let r = 0; r < rounds; r++) {
    const next: [number, number][] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [s0, o0] = pts[i];
      const [s1, o1] = pts[i + 1];
      next.push([s0 + (s1 - s0) * cut, o0 + (o1 - o0) * cut], [s0 + (s1 - s0) * (1 - cut), o0 + (o1 - o0) * (1 - cut)]);
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return profileNormals(pts);
}

/** Normal 2D halus per titik profil [posisi, offset keluar]. */
export function profileNormals(pts: [number, number][]): P[] {
  return pts.map(([s, off], i) => {
    const [sa, oa] = pts[Math.max(0, i - 1)];
    const [sb, ob] = pts[Math.min(pts.length - 1, i + 1)];
    let ns = -(ob - oa);
    let no = sb - sa;
    const len = Math.hypot(ns, no) || 1;
    ns /= len;
    no /= len;
    return { s, off, ns, no };
  });
}

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

type SheetSpec = {
  pts: P[];
  t0: number;
  t1: number;
  /** Jumlah potongan sepanjang t (untuk penyok). */
  tSeg: number;
  at: (s: number, t: number, off: number) => Vec3;
  uv: (s: number, t: number) => Vec2;
  /** Arah s bertambah dan arah keluar, ruang kontainer. */
  sAxis: THREE.Vector3;
  outward: THREE.Vector3;
  /** Penyok halus (meter, ke dalam bernilai negatif). */
  dent?: (s: number, t: number) => number;
  /** Koordinat atlas marka; tanpa ini lembaran tidak bermarka. */
  decal?: (s: number, t: number) => Vec2;
};

/** Lembaran bergelombang dengan normal halus dari profil. */
export function sheet(o: SheetSpec): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const dUvs: number[] = [];
  const n3 = (p: P) => o.sAxis.clone().multiplyScalar(p.ns).addScaledVector(o.outward, p.no).normalize();
  const vert = (p: P, t: number) => {
    const d = o.dent ? o.dent(p.s, t) : 0;
    pos.push(...o.at(p.s, t, p.off + d));
    const n = n3(p);
    nor.push(n.x, n.y, n.z);
    uvs.push(...o.uv(p.s, t));
    dUvs.push(...(o.decal ? o.decal(p.s, t) : NO_DECAL));
  };
  // Urutan segitiga ditentukan sekali dari satu sel: semua sel sejajar.
  const a = new THREE.Vector3(...o.at(o.pts[0].s, o.t0, o.pts[0].off));
  const b = new THREE.Vector3(...o.at(o.pts[1].s, o.t0, o.pts[1].off));
  const c = new THREE.Vector3(...o.at(o.pts[1].s, o.t1, o.pts[1].off));
  const flip = b.clone().sub(a).cross(c.clone().sub(a)).dot(o.outward) < 0;
  for (let j = 0; j < o.tSeg; j++) {
    const ta = o.t0 + ((o.t1 - o.t0) * j) / o.tSeg;
    const tb = o.t0 + ((o.t1 - o.t0) * (j + 1)) / o.tSeg;
    for (let i = 0; i < o.pts.length - 1; i++) {
      const p0 = o.pts[i];
      const p1 = o.pts[i + 1];
      const quad: [P, number][] = flip
        ? [[p0, ta], [p1, tb], [p1, ta], [p0, ta], [p0, tb], [p1, tb]]
        : [[p0, ta], [p1, ta], [p1, tb], [p0, ta], [p1, tb], [p0, tb]];
      for (const [p, t] of quad) vert(p, t);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('decalUv', new THREE.Float32BufferAttribute(dUvs, 2));
  return g;
}

/**
 * Titik atlas yang dijamin kosong: pojok kiri atas area dinding samping, di
 * atas tiang sudut depan, tidak pernah digambari. (Pojok kanan bawah dipakai
 * reefer untuk muka mesinnya.) Bagian cat tanpa marka menunjuk ke sini.
 */
export const NO_DECAL: Vec2 = [0.002, 0.998];

/** Beri atribut decalUv kosong pada geometri cat yang belum punya. */
export function plainDecal(g: THREE.BufferGeometry) {
  if (!g.getAttribute('decalUv')) {
    const n = g.getAttribute('position').count;
    const a = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      a[i * 2] = NO_DECAL[0];
      a[i * 2 + 1] = NO_DECAL[1];
    }
    g.setAttribute('decalUv', new THREE.BufferAttribute(a, 2));
  }
  return g;
}

/**
 * Balok bersudut tumpul (rangka): 6 muka + 12 strip tepi + 8 segitiga sudut =
 * 44 segitiga. Normal tiap vertex = arah dari "inti" balok (balok dikurangi
 * jari-jari), sama dengan titik singgung permukaan membulat, jadi strip
 * tepinya diarsir melengkung — tampak sama dengan RoundedBoxGeometry
 * (108 segitiga) yang dipakai sebelumnya. Rangka satu kontainer berisi
 * ±40 balok seperti ini: 4.300 → 1.800 segitiga.
 */
export function rbox(w: number, h: number, d: number, x: number, y: number, z: number, r = 0.012) {
  const rr = Math.min(r, w / 2.2, h / 2.2, d / 2.2);
  const g = chamferBox(w, h, d, rr);
  g.translate(x, y, z);
  return g;
}

type V3 = [number, number, number];
function chamferBox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const half: V3 = [w / 2, h / 2, d / 2];
  const core: V3 = [half[0] - r, half[1] - r, half[2] - r];
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  const push = (p: V3) => {
    let nx = p[0] - clamp(p[0], core[0]);
    let ny = p[1] - clamp(p[1], core[1]);
    let nz = p[2] - clamp(p[2], core[2]);
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    pos.push(p[0], p[1], p[2]);
    nor.push(nx, ny, nz);
    // Peta cat (belang halus) diproyeksikan seadanya: isinya derau lembut,
    // arah proyeksi tidak terlihat.
    uvs.push((p[0] + p[2]) / 6 + 0.5, (p[1] + p[2] * 0.3) / 2.6 + 0.5);
  };
  const tri = (p0: V3, p1: V3, p2: V3) => {
    // Hadap keluar: normal segitiga searah titik beratnya (balok di pusat).
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const cx = p0[0] + p1[0] + p2[0], cy = p0[1] + p1[1] + p2[1], cz = p0[2] + p1[2] + p2[2];
    if (nx * cx + ny * cy + nz * cz < 0) [p1, p2] = [p2, p1];
    push(p0);
    push(p1);
    push(p2);
  };
  const quad = (p0: V3, p1: V3, p2: V3, p3: V3) => {
    tri(p0, p1, p2);
    tri(p0, p2, p3);
  };
  const at = (i: number, vi: number, j: number, vj: number, k: number, vk: number): V3 => {
    const p: V3 = [0, 0, 0];
    p[i] = vi;
    p[j] = vj;
    p[k] = vk;
    return p;
  };
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const k = (i + 2) % 3;
    for (const s of [1, -1]) {
      // Muka: persegi yang menjorok r dari tepi, di koordinat s*half[i].
      quad(
        at(i, s * half[i], j, -core[j], k, -core[k]),
        at(i, s * half[i], j, core[j], k, -core[k]),
        at(i, s * half[i], j, core[j], k, core[k]),
        at(i, s * half[i], j, -core[j], k, core[k]),
      );
      // Strip tepi antara muka i (s) dan muka j (t), memanjang sepanjang k.
      for (const t of [1, -1]) {
        quad(
          at(i, s * half[i], j, t * core[j], k, -core[k]),
          at(i, s * half[i], j, t * core[j], k, core[k]),
          at(i, s * core[i], j, t * half[j], k, core[k]),
          at(i, s * core[i], j, t * half[j], k, -core[k]),
        );
      }
    }
  }
  // Sudut: segitiga penutup antara tiga ujung strip.
  for (const sx of [1, -1])
    for (const sy of [1, -1])
      for (const sz of [1, -1])
        tri(
          [sx * half[0], sy * core[1], sz * core[2]],
          [sx * core[0], sy * half[1], sz * core[2]],
          [sx * core[0], sy * core[1], sz * half[2]],
        );
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

/** Balok kecil biasa (perangkat keras yang tak perlu dibulatkan). */
export function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.translate(x, y, z);
  return g;
}

export function rod(r: number, h: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'y', seg = 10) {
  const g = new THREE.CylinderGeometry(r, r, h, seg, 1).toNonIndexed();
  if (axis === 'z') g.rotateX(Math.PI / 2);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/**
 * Gabungkan bagian-bagian lalu LAS vertex yang sama (posisi, normal, UV
 * identik) menjadi geometri BERINDEKS. Bagian-bagiannya dibangun tanpa indeks
 * (tiap segitiga vertexnya sendiri), jadi tanpa pengelasan satu kontainer
 * ~8.000 segitiga = ~24.000 vertex shader per instance; dengan 700 kontainer
 * detail itu ±17 juta vertex per frame dan kamera tersendat (terukur 90 ms
 * per frame, bukan karena piksel: di layar seperempat tetap 88 ms). Berindeks,
 * vertex yang dipakai beberapa segitiga dihitung sekali dan GPU memakai cache
 * vertex-nya — seperti aset GLB lama.
 */
/**
 * sRGB 0–255 → linear, sebagai tabel. Dipanggil untuk ratusan ribu piksel
 * logo saat halaman dibuka; `** 2.4` per piksel terukur ±470 ms CPU di sana.
 */
const SRGB_LIN = Float32Array.from({ length: 256 }, (_, c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
/** Seperti SRGB_LIN, untuk nilai yang bisa pecahan (rata-rata warna). */
const srgbLin = (c: number) => SRGB_LIN[Math.max(0, Math.min(255, Math.round(c)))];

export const merge = (parts: THREE.BufferGeometry[]) => {
  const g = mergeVertices(mergeGeometries(parts, false)!);
  g.computeBoundingSphere();
  return g;
};

/** Jumlah segitiga satu geometri, berindeks atau tidak. */
export const triangleCount = (g: THREE.BufferGeometry) =>
  (g.getIndex()?.count ?? g.getAttribute('position').count) / 3;

// --- atlas marka ------------------------------------------------------------

/** Atlas marka: atas = dinding samping (panjang × tinggi), bawah-kiri = pintu. */
export type Atlas = { w: number; h: number; side: number; doorW: number; doorH: number };

function atlasFor(length: number): Atlas {
  // 40ft diberi kanvas lebih lebar supaya huruf kecilnya setajam 20ft.
  const w = length > 9 ? 3072 : 2048;
  const side = Math.round((w * BOX.height) / length);
  const doorH = 1024;
  const doorW = Math.round((doorH * BOX.width) / BOX.height);
  return { w, h: side + doorH, side, doorW, doorH };
}

export const sideUv = (A: Atlas) => (u01: number, t01: number): Vec2 => [u01, 1 - ((1 - t01) * A.side) / A.h];
export const doorUv = (A: Atlas) => (u01: number, t01: number): Vec2 => [
  (u01 * A.doorW) / A.w,
  1 - (A.side + (1 - t01) * A.doorH) / A.h,
];

export const NARROW = "'Arial Narrow', 'Roboto Condensed', Arial, sans-serif";

export const INK = '#1c1e20';
/**
 * Warna nomor kontainer di badan dry/GP: putih untuk semua livery, kecuali
 * badannya putih/abu sangat terang (mis. Yang Ming, OOCL) — di sana hitam.
 */
export function gpCodeInk(bodyColor: string): string {
  // Nilai sRGB (bukan linear) supaya ambangnya sama dengan yang terlihat.
  const c = new THREE.Color(bodyColor).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  // Luminans relatif dari sRGB: > 0,75 = badan putih / hampir putih.
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum > 0.75 ? INK : '#ffffff';
}
const TEAL = '#2ba3bf';

/** Bintang tujuh Maersk, titik ke atas. */
function starPath(g: CanvasRenderingContext2D, cx: number, cy: number, R: number) {
  const r = R * 0.34;
  g.beginPath();
  for (let i = 0; i < 14; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 7;
    const rad = i % 2 === 0 ? R : r;
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
}

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Logo Maersk: kotak teal bersudut bulat, bingkai putih, bintang putih. (cx, cy) pusat. */
function drawLogo(g: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  g.save();
  const x = cx - size / 2;
  const y = cy - size / 2;
  roundRect(g, x, y, size, size, size * 0.12);
  g.fillStyle = '#ffffff';
  g.fill();
  const b = size * 0.035;
  roundRect(g, x + b, y + b, size - 2 * b, size - 2 * b, size * 0.1);
  g.fillStyle = TEAL;
  g.fill();
  starPath(g, cx, cy + size * 0.02, size * 0.4);
  g.fillStyle = '#ffffff';
  g.fill();
  g.restore();
}

/** Tabel berat di pintu: label kiri, dua kolom angka rata kanan. */
export function drawWeightTable(
  g: CanvasRenderingContext2D,
  rows: [string, string, string][],
  x0: number,
  xB: number,
  xC: number,
  y0: number,
  h: number,
  step: number,
) {
  g.font = `bold ${h}px ${NARROW}`;
  g.textBaseline = 'top';
  rows.forEach(([a, b, c], i) => {
    const y = y0 + i * step;
    g.textAlign = 'left';
    g.fillText(a, x0, y);
    g.textAlign = 'right';
    g.fillText(b, xB, y);
    g.fillText(c, xC, y);
  });
  g.textAlign = 'left';
}

/**
 * Kode pemilik + nomor seri + check digit dalam kotak — NOMOR ASLI tiap
 * kontainer. Hurufnya digambar shader per instance (lihat containerCode.ts);
 * di atlas hanya kotak check digit-nya dan zona tempat huruf akan muncul.
 */
export function drawCode(
  g: CanvasRenderingContext2D,
  zones: CodeZone[],
  x: number,
  y: number,
  h: number,
  alignRight: boolean,
) {
  const cw = MAP.ownerSerial.length * h * SLOT_ASPECT;
  const bw = h * 0.82;
  const gap = h * 0.3;
  const x0 = alignRight ? x - cw - gap - bw : x;
  addZone(zones, x0, y, h, MAP.ownerSerial);
  g.lineWidth = Math.max(2, h * 0.09);
  g.strokeRect(x0 + cw + gap, y - h * 0.06, bw, h * 1.08);
  addZone(zones, x0 + cw + gap + bw / 2, y, h, MAP.check, 'center');
  return { x0, x1: x0 + cw + gap + bw };
}

/** MAERSK: huruf tebal, diregangkan melebar seperti logotype aslinya. */
const BRAND_FONT = "900 PXpx 'Arial Black', 'Segoe UI Black', Arial, sans-serif";
const BRAND_STRETCH = 1.22;

export function brandWidth(g: CanvasRenderingContext2D, text: string, h: number, spacing: number) {
  g.font = BRAND_FONT.replace('PX', String(h));
  let w = 0;
  for (const ch of text) w += g.measureText(ch).width * BRAND_STRETCH + spacing;
  return w - spacing;
}
export function drawBrand(
  g: CanvasRenderingContext2D,
  text: string,
  color: string,
  x: number,
  cy: number,
  h: number,
  spacing: number,
) {
  g.save();
  g.font = BRAND_FONT.replace('PX', String(h));
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillStyle = color;
  let cx = x;
  for (const ch of text) {
    g.save();
    g.translate(cx, cy);
    g.scale(BRAND_STRETCH, 1);
    g.fillText(ch, 0, 0);
    g.restore();
    cx += g.measureText(ch).width * BRAND_STRETCH + spacing;
  }
  g.restore();
}

/** Logo dari berkas yang digambar menyusul setelah gambarnya termuat. */
/**
 * Logo berkas yang digambar menyusul setelah termuat: dimuatkan (contain) ke
 * kotak w×h berpusat di (cx, cy). `body` = cat badan, untuk memutuskan perlu
 * tidaknya papan latar.
 */
export type PendingLogo = {
  file: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  body: string;
  /**
   * Warna tulisan livery. Logo yang kontrasnya kurang terhadap cat digambar
   * SATU WARNA ini langsung di atas cat (tanpa papan latar), seperti logo cat
   * putih di kontainer sungguhan.
   */
  ink?: string;
  /** Potongan gambar yang dipakai, pecahan 0–1 [x, y, w, h] dari logo terpangkas. */
  crop?: [number, number, number, number];
};

/**
 * Logo + teks merek di dinding samping, diperkecil bila tidak muat di antara
 * kedua tiang sudut. Logo bawaan (bintang Maersk) digambar langsung; logo
 * berkas dicatat di `pending` untuk digambar setelah termuat.
 */
export function drawSideBrand(
  g: CanvasRenderingContext2D,
  liv: Livery,
  length: number,
  m: (v: number) => number,
  pending: PendingLogo[],
  zones?: CodeZone[],
) {
  const H = BOX.height;
  const is40 = length > 9;
  if (SIDE_LAYOUT[liv.code] === 'kline-center') {
    drawKLine(g, length, m, zones, liv.textColor, liv.bodyColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'spil-stripe') {
    drawStripe(g, length, m, pending, {
      webColor: liv.textColor,
      lightBody: isLight(liv.bodyColor),
      letters: 'SPIL',
      letterColor: '#B5202A',
      letterFont: "700 PXpx 'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
      web: 'www.spil.co.id',
    });
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'tanto-stripe') {
    drawStripe(g, length, m, pending, {
      webColor: liv.textColor,
      lightBody: isLight(liv.bodyColor),
      letters: 'TANTO',
      letterColor: '#1B3A80',
      letterFont: "900 PXpx 'Arial Black', Arial, 'Segoe UI', sans-serif",
      web: 'www.tantonet.com',
      // Bendera = bagian atas berkas logo (bagian bawahnya tulisan TANTO yang
      // di sini digambar sendiri supaya memenuhi tinggi pita).
      flag: liv.logoFile ? { file: liv.logoFile, crop: [0, 0, 1, 0.38], h: 0.5 } : undefined,
    });
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'ctp-stripe') {
    drawStripe(g, length, m, pending, {
      webColor: liv.textColor,
      lightBody: isLight(liv.bodyColor),
      letters: 'CTP',
      letterColor: '#1E2F6E',
      letterFont: "700 PXpx Georgia, 'Times New Roman', serif",
      emblem: { draw: drawCtpEmblem, h: 0.36 },
    });
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'rcl-text') {
    drawRcl(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'cmacgm-center') {
    drawCmaCgm(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'wanhai-text') {
    drawWanHai(g, length, m, liv.bodyColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'triton-vertical') {
    drawTriton(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'sitc-center') {
    drawSitc(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'samudera-flag') {
    drawSamudera(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'temas-line') {
    drawTemas(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'ues-vertical') {
    drawUes(g, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'tex-vertical') {
    drawTex(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'kmtc-line') {
    drawKmtc(g, length, m, liv.textColor, liv.bodyColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'uasc-spaced') {
    drawUasc(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'bluesky-circle') {
    // Paling kiri badan, tepat di sebelah tiang sudut, sedikit di atas tengah.
    const r = m(is40 ? 0.5 : 0.42);
    drawBlueSky(g, m(0.65) + r, m(BOX.height * 0.42), r);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'florens-center') {
    drawFlorens(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'cronos-band') {
    drawCronos(g, length, m);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'apl-eagle') {
    // Tengah badan: lebar logo ±2,4 m (40ft) / ±1,9 m (20ft).
    const w = m(is40 ? 2.4 : 1.9);
    drawAplLogo(g, m(length / 2) - w / 2 - m(0.15), m(BOX.height * 0.2), w, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'cai-logo') {
    // Paling kiri badan (±0,7 m dari tiang sudut), bagian atas — sesuai foto.
    drawCaiLogo(g, m(0.7), m(BOX.height * 0.17), m(0.55), liv.textColor, liv.bodyColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'beacon-box') {
    drawBeacon(g, length, m);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'dongfang-panel') {
    drawDongFang(g, length, m, liv.textColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'hamburg-sud') {
    drawHamburgSud(g, length, m, liv.textColor, liv.bodyColor);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'seaco-top') {
    drawSeaco(g, length, m);
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'seaco-reefer') {
    drawSeaco(g, length, m, { color: '#E2141B', px: is40 ? 0.8 : 0.62, x: is40 ? 1.5 : 0.75, y: 0.4 });
    return;
  }
  if (SIDE_LAYOUT[liv.code] === 'meratus-top') {
    drawMeratusTop(g, length, m, liv.textColor);
    return;
  }
  // Berkas logo dari master didahulukan; bintang bawaan hanya cadangan
  // kalau livery Maersk belum diberi berkas.
  const builtin = liv.logoFile ? undefined : BUILTIN_LOGO[liv.code];
  const hasLogo = liv.logoPos !== 'NONE' && (!!builtin || !!liv.logoFile);
  const text = liv.brandText;
  const avail = m(length - 2 * 0.55);
  const cy = m(H * 0.5);

  // Logo berkas TANPA teks merek: biasanya logo lengkap yang sudah memuat
  // tulisannya sendiri (bintang + MAERSK, MERATUS + simbol) dan bentuknya
  // lebar. Diberi kotak selebar dinding, tingginya dari logo_scale — bukan
  // kotak persegi yang membuat logo lebar mengecil.
  if (hasLogo && !builtin && !text && liv.logoFile) {
    const h = m(H * (is40 ? liv.logoScale : liv.logoScale * 0.9));
    pending.push({ file: liv.logoFile, cx: m(length / 2), cy, w: avail * 0.8, h, body: liv.bodyColor, ink: liv.textColor });
    return;
  }

  let logo = hasLogo ? m(H * (is40 ? liv.logoScale : liv.logoScale * 0.9)) : 0;
  let textH = text ? m(H * (is40 ? 0.36 : 0.3)) : 0;
  let gap = hasLogo && text ? logo * (is40 ? 0.42 : 0.3) : 0;
  let spacing = textH * 0.16;
  const tw = () => (text ? brandWidth(g, text, textH, spacing) : 0);
  let total = logo + gap + tw();
  if (total > avail) {
    const k = avail / total;
    logo *= k;
    textH *= k;
    gap *= k;
    spacing *= k;
    total = logo + gap + tw();
  }
  const lx = m(length / 2) - total / 2;
  const logoFirst = liv.logoPos !== 'RIGHT';
  const logoCx = logoFirst ? lx + logo / 2 : lx + total - logo / 2;
  const textX = logoFirst ? lx + logo + gap : lx;
  if (hasLogo) {
    if (builtin === 'maersk-star') drawLogo(g, logoCx, cy, logo);
    else if (liv.logoFile) pending.push({ file: liv.logoFile, cx: logoCx, cy, w: logo, h: logo, body: liv.bodyColor, ink: liv.textColor });
  }
  if (text) drawBrand(g, text, liv.textColor, textX, cy + textH * 0.04, textH, spacing);
}

/** Lebar pita SPIL dan jaraknya dari tiang sudut kiri (meter). */
const SPIL_STRIPE = { w: 0.5, fromLeft: 0.62 };

/** Warna terang (luminansi relatif > 0,6), mis. badan reefer putih. */
function isLight(hex: string) {
  const v = hex.replace('#', '');
  return relLum(parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)) > 0.6;
}

type StripeOpts = {
  letters: string;
  letterColor: string;
  /** Font dengan placeholder PX untuk ukuran piksel. */
  letterFont: string;
  web?: string;
  /** Bendera/lambang di puncak pita, dari berkas logo (opsional dipotong). */
  flag?: { file: string; crop: [number, number, number, number]; h: number };
  /** Warna alamat web (warna tulisan livery). */
  webColor: string;
  /** Badan berwarna terang (reefer putih): pita putih diberi garis tepi. */
  lightBody: boolean;
  /** Lambang di puncak pita yang digambar di kode (tanpa berkas). */
  emblem?: { draw: (g: CanvasRenderingContext2D, cx: number, cy: number, size: number) => void; h: number };
};

/**
 * Pita putih tegak setinggi dinding di ujung KIRI dinding samping (atlas
 * terbaca kiri→kanan di kedua sisi), berisi huruf bertumpuk — SPIL merah,
 * TANTO navy di bawah benderanya — dan alamat web putih di atas, di kanan
 * pita. Sesuai foto kontainer asli. y = meter dari atas.
 */
function drawStripe(
  g: CanvasRenderingContext2D,
  length: number,
  m: (v: number) => number,
  pending: PendingLogo[],
  o: StripeOpts,
) {
  const H = BOX.height;
  const x0 = m(SPIL_STRIPE.fromLeft);
  const x1 = x0 + m(SPIL_STRIPE.w);
  const top = m(0.16);
  const bot = m(H - 0.16);
  const STRIPE = '#F4F4F2';
  g.save();
  g.fillStyle = STRIPE;
  g.fillRect(x0, top, x1 - x0, bot - top);
  if (o.lightBody) {
    g.strokeStyle = '#C3C7CB';
    g.lineWidth = m(0.015);
    g.strokeRect(x0, top, x1 - x0, bot - top);
  }
  let lettersTop = top;
  if (o.flag) {
    const fh = m(o.flag.h);
    pending.push({
      file: o.flag.file,
      cx: (x0 + x1) / 2,
      cy: top + m(0.06) + fh / 2,
      w: (x1 - x0) * 0.86,
      h: fh,
      body: STRIPE,
      crop: o.flag.crop,
    });
    lettersTop = top + m(0.12) + fh;
  } else if (o.emblem) {
    const eh = m(o.emblem.h);
    o.emblem.draw(g, (x0 + x1) / 2, top + m(0.08) + eh / 2, eh);
    lettersTop = top + m(0.14) + eh;
  }
  // Huruf bertumpuk, tersebar merata sepanjang sisa pita.
  const letters = [...o.letters];
  const slot = (bot - lettersTop) / letters.length;
  const h = Math.min(slot * 0.78, (x1 - x0) * 1.05);
  g.fillStyle = o.letterColor;
  g.textAlign = 'center';
  g.font = o.letterFont.replace('PX', String(h));
  // Tengah huruf diukur dari bentuknya, bukan baseline 'middle' (yang membuat
  // L menempel ke rel bawah). Baseline diatur SEBELUM mengukur: ukuran
  // bergantung padanya, dan sisa 'top' dari gambar sebelumnya menggeser
  // huruf pertama.
  g.textBaseline = 'alphabetic';
  letters.forEach((ch, i) => {
    const t = g.measureText(ch);
    const mid = (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2;
    g.fillText(ch, (x0 + x1) / 2, lettersTop + slot * (i + 0.5) + mid);
  });
  if (o.web) {
    g.fillStyle = o.webColor;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.font = `600 ${m(0.17)}px 'Segoe UI', Arial, sans-serif`;
    g.fillText(o.web, x1 + m(0.4), m(0.3));
  }
  g.restore();
}

/**
 * K LINE: seperti foto kontainer asli — “K” besar bertanda kutip dan LINE
 * putih bergaya serif di tengah, bendera putih kecil berlambang K merah di
 * kiri atas, kode ukuran (2 digit pertama kode ISO, per kontainer) di
 * kiri atas, dan www.kline.com di atas, di kiri nomor kontainer.
 */
function drawKLine(
  g: CanvasRenderingContext2D,
  length: number,
  m: (v: number) => number,
  zones: CodeZone[] | undefined,
  /** Warna tulisan & bendera: putih di GP merah, merah di reefer putih. */
  ink: string,
  /** Warna lambang K di bendera = warna badan (kebalikan bendera). */
  body: string,
) {
  const H = BOX.height;
  const is40 = length > 9;
  const SERIF = "Georgia, 'Times New Roman', 'Book Antiqua', serif";
  g.save();
  g.fillStyle = ink;
  g.textBaseline = 'alphabetic';

  // “K” LINE — huruf K lebih besar, alasnya sejajar dengan LINE.
  const kH = m(is40 ? 0.95 : 0.72);
  const lineH = kH * 0.66;
  const lineSp = lineH * 0.22;
  g.font = `700 ${kH}px ${SERIF}`;
  const kW = g.measureText('K').width;
  g.font = `700 ${lineH * 0.5}px ${SERIF}`;
  const qW = g.measureText('\u201C').width;
  g.font = `700 ${lineH}px ${SERIF}`;
  const lW = [...'LINE'].reduce((w, ch) => w + g.measureText(ch).width, 0) + lineSp * 3;
  const gap = kH * 0.32;
  const total = qW + kW + qW + gap + lW;
  // Sedikit ke kiri dari tengah, seperti di foto.
  let x = m(length * (is40 ? 0.46 : 0.48)) - total / 2;
  const base = m(H * 0.5) + kH * 0.36;
  g.font = `700 ${lineH * 0.5}px ${SERIF}`;
  g.fillText('\u201C', x, base - kH * 0.58);
  x += qW;
  g.font = `700 ${kH}px ${SERIF}`;
  g.fillText('K', x, base);
  x += kW;
  g.font = `700 ${lineH * 0.5}px ${SERIF}`;
  g.fillText('\u201D', x, base - kH * 0.58);
  x += qW + gap;
  g.font = `700 ${lineH}px ${SERIF}`;
  for (const ch of 'LINE') {
    g.fillText(ch, x, base);
    x += g.measureText(ch).width + lineSp;
  }

  // Bendera putih kecil, tepi berkibar, lambang K merah.
  const fx = m(is40 ? 1.25 : 0.95);
  const fy = m(0.42);
  const fw = m(0.42);
  const fh = m(0.27);
  g.beginPath();
  g.moveTo(fx, fy);
  g.quadraticCurveTo(fx + fw * 0.5, fy - fh * 0.12, fx + fw, fy + fh * 0.04);
  g.lineTo(fx + fw, fy + fh * 1.04);
  g.quadraticCurveTo(fx + fw * 0.5, fy + fh * 0.88, fx, fy + fh);
  g.closePath();
  g.fill();
  g.fillStyle = body;
  g.font = `700 ${fh * 0.62}px ${SERIF}`;
  g.textAlign = 'center';
  g.fillText('K', fx + fw * 0.5, fy + fh * 0.72);
  g.textAlign = 'left';
  g.fillStyle = ink;

  // Kode ukuran: dua digit pertama kode ISO kontainer ITU (45, 22, ...).
  if (zones) addZone(zones, m(0.38), m(0.4), m(0.2), [11, 12]);

  // Alamat web di atas, di kiri nomor kontainer.
  g.font = `600 ${m(0.13)}px 'Segoe UI', Arial, sans-serif`;
  g.textAlign = 'right';
  g.textBaseline = 'top';
  g.fillText('www.kline.com', m(length - (is40 ? 1.9 : 1.75)), m(0.3));
  g.restore();
}

/**
 * RCL: huruf "R C L" putih bergaya serif tebal, besar, berjarak lebar, di
 * tengah dinding samping — seperti kontainer RCL aslinya (tanpa oval logo).
 */
function drawRcl(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  g.save();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const h = m(is40 ? 1.3 : 1.12);
  g.font = `700 ${h}px Georgia, 'Times New Roman', serif`;
  const gap = h * (is40 ? 1.25 : 1.0);
  const cx = m(length * 0.53);
  const t = g.measureText('R');
  const base = m(H * 0.5) + (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2;
  ['R', 'C', 'L'].forEach((ch, i) => g.fillText(ch, cx + (i - 1) * gap, base));
  g.restore();
}

/**
 * CMA CGM: tulisan "CMA CGM" tebal di tengah dinding (sedikit ke kanan), dan
 * dua sapuan kuas — satu melengkung naik dari kiri di atas tulisan, satu dari
 * bawah tulisan naik ke kanan — seperti logo pada kontainer aslinya.
 */
function drawCmaCgm(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  g.save();
  g.fillStyle = color;
  // Tulisan: tinggi huruf ±0,5 m (40ft), dipersempit bila tak muat (20ft).
  let h = m(is40 ? 0.72 : 0.56);
  const font = (px: number) => `900 ${px}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  g.font = font(h);
  const avail = m(length - 2 * 0.7) * 0.7;
  let w = g.measureText('CMA CGM').width;
  if (w > avail) {
    h *= avail / w;
    g.font = font(h);
    w = g.measureText('CMA CGM').width;
  }
  const cx = m(length * (is40 ? 0.56 : 0.52));
  const cy = m(H * 0.53);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('CMA CGM', cx, cy);
  // Sapuan kuas: bentuk tertutup dari dua kurva, tebal di tengah, runcing di ujung.
  const swoosh = (pts: [number, number][], thick: number) => {
    const [a, c1, c2, b] = pts;
    g.beginPath();
    g.moveTo(a[0], a[1]);
    g.bezierCurveTo(c1[0], c1[1] - thick, c2[0], c2[1] - thick, b[0], b[1]);
    g.bezierCurveTo(c2[0], c2[1] + thick, c1[0], c1[1] + thick, a[0], a[1]);
    g.closePath();
    g.fill();
  };
  const L = w / 2;
  const t = h * 0.12;
  // Atas: dari kiri atas huruf "A" naik melengkung ke kanan atas.
  swoosh(
    [
      [cx - L * 0.72, cy - h * 0.62],
      [cx - L * 0.6, cy - h * 1.1],
      [cx - L * 0.32, cy - h * 1.45],
      [cx - L * 0.02, cy - h * 1.62],
    ],
    t,
  );
  // Bawah: dari bawah "CG" naik ke kanan, berakhir di bawah "M".
  swoosh(
    [
      [cx + L * 0.04, cy + h * 1.42],
      [cx + L * 0.3, cy + h * 1.32],
      [cx + L * 0.55, cy + h * 1.0],
      [cx + L * 0.72, cy + h * 0.6],
    ],
    t,
  );
  g.restore();
}

/**
 * WAN HAI: "WAN HAI" miring tebal, besar di tengah dinding. Di badan navy
 * hurufnya BERONGGA — isinya warna badan, bergaris tepi putih — kecuali kedua
 * "A" yang merah, seperti kontainer aslinya. Di badan terang (reefer) huruf
 * diisi navy dan garis tepinya tidak perlu.
 */
function drawWanHai(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, body: string) {
  const H = BOX.height;
  const is40 = length > 9;
  const light = isLight(body);
  const fill = light ? '#1C2F5E' : body;
  const red = '#E3302B';
  let h = m(is40 ? 0.95 : 0.78);
  const font = (px: number) => `900 ${px}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  const word = ['W', 'A', 'N', ' ', 'H', 'A', 'I'];
  const track = () => h * 0.12;
  const widthOf = () => {
    g.font = font(h);
    return word.reduce((s, ch) => s + (ch === ' ' ? h * 0.55 : g.measureText(ch).width + track()), -track());
  };
  // Lebar tulisan ±70% panjang dinding (seperti foto 20ft), diperkecil bila lebih.
  const avail = m(length - 2 * 0.6) * (is40 ? 0.62 : 0.74);
  let w = widthOf();
  if (w > avail) {
    h *= avail / w;
    w = widthOf();
  }
  g.save();
  g.font = font(h);
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(1.5, h * 0.05);
  g.strokeStyle = '#FFFFFF';
  const t = g.measureText('W');
  const base = m(H * 0.52) + (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2;
  let x = m(length * 0.5) - w / 2;
  for (const ch of word) {
    if (ch === ' ') {
      x += h * 0.55;
      continue;
    }
    const cw = g.measureText(ch).width;
    g.save();
    // Miring ±12° ke kanan, berporos di garis dasar huruf.
    g.translate(x, base);
    g.transform(1, 0, -0.21, 1, 0, 0);
    g.fillStyle = ch === 'A' ? red : fill;
    g.fillText(ch, 0, 0);
    if (!light) g.strokeText(ch, 0, 0);
    g.restore();
    x += cw + track();
  }
  g.restore();
}

/**
 * TRITON: huruf T-R-I-T-O-N putih bergaya slab serif, BERSUSUN TEGAK (satu
 * huruf di bawah yang lain, tetap tegak) dekat ujung kiri dinding samping,
 * memenuhi ±65% tinggi dinding — seperti kontainer Triton aslinya.
 */
function drawTriton(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  const letters = ['T', 'R', 'I', 'T', 'O', 'N'];
  const pitch = m((H * 0.66) / letters.length);
  const h = pitch * 0.95;
  g.save();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `700 ${h}px Rockwell, 'Roboto Slab', 'Courier New', Georgia, serif`;
  // Tinggi huruf kapital yang sebenarnya, supaya susunannya pas di tengah.
  const cap = g.measureText('T').actualBoundingBoxAscent || h * 0.72;
  // Dekat ujung kiri, sejajar logo TEX (drawTex, cx 0.9 m); sama untuk 20ft dan 40ft.
  const cx = m(0.9);
  const top = m(H * 0.17) + (pitch - cap) / 2;
  // Huruf di foto lebar dan gemuk: diregangkan mendatar 25%.
  const wide = 1.25;
  letters.forEach((ch, i) => {
    g.save();
    g.translate(cx, top + i * pitch + cap);
    g.scale(wide, 1);
    g.fillText(ch, 0, 0);
    g.restore();
  });
  g.restore();
}

/** Letak potongan stensil tiap huruf UES (pecahan tinggi kapital dari atas). */
const UES_CUT: Record<string, number> = { U: 0.78, E: 0.5, S: 0.55 };

/**
 * Satu huruf UES: sans sangat tebal, miring, sedikit dirampingkan, dengan satu
 * celah stensil miring (seperti cat semprot di foto). Digambar di kanvas
 * sendiri supaya celahnya tidak menghapus marka lain. capTop = jarak dari
 * atas kanvas ke puncak huruf kapital.
 */
function uesGlyph(ch: string, px: number, color: string) {
  const w = Math.ceil(px * 1.1);
  const h = Math.ceil(px * 1.05);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const q = c.getContext('2d')!;
  q.fillStyle = color;
  q.textAlign = 'center';
  q.textBaseline = 'alphabetic';
  q.font = `900 ${px}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  const cap = q.measureText(ch).actualBoundingBoxAscent || px * 0.72;
  const base = (h + cap) / 2;
  // Miring 0.22 dan lebar 80%, poros di tengah tinggi huruf.
  q.setTransform(0.8, 0, -0.22, 1, w / 2 + 0.22 * (base - cap / 2), 0);
  q.fillText(ch, 0, base);
  q.setTransform(1, 0, 0, 1, 0, 0);
  q.globalCompositeOperation = 'destination-out';
  const yc = base - cap + cap * (UES_CUT[ch] ?? 0.5);
  const gap = px * 0.055;
  const rise = w * 0.18;
  q.beginPath();
  q.moveTo(0, yc + rise - gap / 2);
  q.lineTo(w, yc - rise - gap / 2);
  q.lineTo(w, yc - rise + gap / 2);
  q.lineTo(0, yc + rise + gap / 2);
  q.closePath();
  q.fill();
  return { c, capTop: base - cap };
}

/**
 * UES: huruf U-E-S putih tebal miring bergaya stensil, BERSUSUN TEGAK dekat
 * ujung kiri dinding samping (tinggi huruf ±0,42 m, jarak 0,69 m) — foto
 * kontainer UETU asli.
 */
function drawUes(g: CanvasRenderingContext2D, m: (v: number) => number, color: string) {
  const px = m(0.59);
  const pitch = m(0.69);
  const top = m(0.35);
  const cx = m(0.8);
  ['U', 'E', 'S'].forEach((ch, i) => {
    const { c, capTop } = uesGlyph(ch, px, color);
    g.drawImage(c, cx - c.width / 2, top + i * pitch - capTop);
  });
}

/**
 * Logo UES di pintu: "UES" stensil miring mendatar, di bawahnya
 * "International (HK) Holdings Ltd." kecil. (cx, top) = tengah & puncak
 * huruf; s = piksel per meter pintu.
 */
function drawUesDoor(g: CanvasRenderingContext2D, cx: number, top: number, s: number, color: string) {
  const px = s * 0.29;
  const step = s * 0.2;
  ['U', 'E', 'S'].forEach((ch, i) => {
    const { c, capTop } = uesGlyph(ch, px, color);
    g.drawImage(c, cx + (i - 1) * step - c.width / 2, top - capTop);
  });
  g.save();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `italic 600 ${s * 0.055}px 'Segoe UI', Arial, sans-serif`;
  g.fillText('International (HK) Holdings Ltd.', cx, top + s * 0.31, s * 0.66);
  g.restore();
}

/**
 * UASC: empat huruf U-A-S-C putih sans tebal tersebar merata dari ±20% sampai
 * ±80% panjang dinding, sedikit di atas tengah; www.uasc.net kecil di bawah
 * tengahnya (foto kontainer asli).
 */
function drawUasc(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  const px = m(is40 ? 0.62 : 0.5);
  g.save();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `700 ${px}px 'Arial Black', 'Segoe UI', Arial, sans-serif`;
  const base = m(H * 0.56);
  const x0 = m(length * 0.2), x1 = m(length * 0.8);
  ['U', 'A', 'S', 'C'].forEach((ch, i) => g.fillText(ch, x0 + ((x1 - x0) * i) / 3, base));
  g.font = `600 ${px * 0.24}px 'Segoe UI', Arial, sans-serif`;
  g.fillText('www.uasc.net', m(length * 0.5), base + px * 0.5);
  g.restore();
}

/**
 * Logo Blue Sky Intermodal: lingkaran biru langit, "Blue Sky" putih (B dan S
 * menjorok keluar lingkaran di kiri), "intermodal" kecil di bawahnya.
 * (cx, cy) pusat, r jari-jari.
 */
function drawBlueSky(g: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  g.save();
  g.fillStyle = '#2EA3E3';
  g.beginPath();
  g.ellipse(cx, cy, r * 0.88, r, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#FFFFFF';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `500 ${r * 0.5}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  g.fillText('Blue Sky', cx - r * 0.12, cy + r * 0.05, r * 2.1);
  g.font = `400 ${r * 0.24}px 'Segoe UI', Arial, sans-serif`;
  g.fillText('intermodal', cx, cy + r * 0.4);
  g.restore();
}

/**
 * FLORENS: kotak biru persegi berisi dua pita kuning melengkung (huruf F
 * bergaya), lalu "FLORENS" putih serif tebal, di tengah dinding (foto asli).
 */
function drawFlorens(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  const s = m(is40 ? 0.58 : 0.46); // sisi kotak (logo ±1/4 panjang badan, foto asli)
  g.save();
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  let px = s * 0.82;
  const font = (p: number) => `700 ${p}px Georgia, 'Times New Roman', serif`;
  g.font = font(px);
  const avail = m(length - 2 * 0.6) * (is40 ? 0.45 : 0.62) - s * 1.2;
  if (g.measureText('FLORENS').width > avail) {
    px *= avail / g.measureText('FLORENS').width;
    g.font = font(px);
  }
  const tw = g.measureText('FLORENS').width;
  const total = s + s * 0.2 + tw;
  const x = m(length / 2) - total / 2;
  const y = m(H * 0.5) - s / 2;
  // Kotak biru + pita kuning.
  g.fillStyle = '#1F4E9C';
  g.fillRect(x, y, s, s);
  g.strokeStyle = '#F2C230';
  g.lineCap = 'round';
  g.lineWidth = s * 0.13;
  for (const k of [0.32, 0.6]) {
    g.beginPath();
    g.moveTo(x + s * 0.2, y + s * (k + 0.38));
    g.quadraticCurveTo(x + s * 0.3, y + s * (k - 0.12), x + s * 0.85, y + s * (k - 0.1));
    g.stroke();
  }
  // Tulisan.
  g.fillStyle = color;
  g.fillText('FLORENS', x + s * 1.2, y + s * 0.5 + (g.measureText('F').actualBoundingBoxAscent || px * 0.7) / 2);
  g.restore();
}

/**
 * CRONOS: pita biru tegak di ujung paling kiri dinding (±0,7 m dari tiang),
 * dari ±10% sampai ±92% tinggi. Di atasnya kotak putih berlogo kuda laut biru
 * bergelombang, lalu C-R-O-N-O-S putih serif bersusun tegak (foto asli).
 */
function drawCronos(g: CanvasRenderingContext2D, length: number, m: (v: number) => number) {
  const H = BOX.height;
  const is40 = length > 9;
  const w = m(is40 ? 0.55 : 0.5);
  const x = m(0.7);
  const top = m(H * 0.1);
  const bottom = m(H * 0.92);
  g.save();
  g.fillStyle = '#2F62B8';
  g.fillRect(x, top, w, bottom - top);
  // Kotak putih berlogo di atas pita.
  const bh = w * 0.62;
  g.fillStyle = '#F4F5F3';
  g.fillRect(x, top, w, bh);
  g.strokeStyle = '#2F62B8';
  g.lineWidth = Math.max(1, w * 0.035);
  // Kuda laut bergelombang: kepala bulat + ekor melingkar, di atas garis ombak.
  g.beginPath();
  g.arc(x + w * 0.4, top + bh * 0.42, bh * 0.16, Math.PI * 0.9, Math.PI * 2.2);
  g.quadraticCurveTo(x + w * 0.62, top + bh * 0.62, x + w * 0.5, top + bh * 0.76);
  g.arc(x + w * 0.56, top + bh * 0.72, bh * 0.07, Math.PI, Math.PI * 2.4);
  g.stroke();
  g.beginPath();
  for (let i = 0; i <= 10; i++) {
    const xx = x + w * (0.12 + 0.76 * (i / 10));
    const yy = top + bh * 0.82 + Math.sin(i * 1.3) * bh * 0.05;
    if (i === 0) g.moveTo(xx, yy);
    else g.lineTo(xx, yy);
  }
  g.stroke();
  // Huruf CRONOS tegak.
  g.fillStyle = '#FFFFFF';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const letters = ['C', 'R', 'O', 'N', 'O', 'S'];
  const t0 = top + bh + w * 0.12;
  const pitch = (bottom - w * 0.06 - t0) / letters.length;
  const px = Math.min(pitch * 0.9, w * 0.72);
  g.font = `700 ${px}px Georgia, 'Times New Roman', serif`;
  const cap = g.measureText('C').actualBoundingBoxAscent || px * 0.72;
  letters.forEach((ch, i) => g.fillText(ch, x + w / 2, t0 + i * pitch + (pitch - cap) / 2 + cap));
  // Titik-titik warna kecil di kanan pita (ciri logo, foto asli).
  for (const [k, c] of [[0, '#E6413A'], [1, '#2FA5DE'], [2, '#9BC53D']] as const) {
    g.fillStyle = c;
    g.fillRect(x + w + w * 0.05, top + (bottom - top) * 0.58 + k * w * 0.1, w * 0.08, w * 0.08);
  }
  g.restore();
}

/**
 * Logo APL: elang merah-oranye bersayap lurus lebar (sayap bergaris bulu)
 * dengan kepala kecil di tengah, di atas "APL" putih sangat tebal; kotak
 * putih kecil di kanan atas L. (x, y) kiri atas, w lebar seluruh logo.
 */
function drawAplLogo(g: CanvasRenderingContext2D, x: number, y: number, w: number, color: string) {
  const red = '#E8452C';
  const eh = w * 0.21; // tinggi elang (sayap tebal seperti foto)
  const cx = x + w * 0.46;
  g.save();
  g.fillStyle = red;
  // Sayap: dua trapesium meruncing ke ujung, sedikit naik di ujung.
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(cx + s * w * 0.04, y + eh * 0.25);
    g.lineTo(cx + s * w * 0.46, y + eh * 0.05);
    g.lineTo(cx + s * w * 0.42, y + eh * 0.55);
    g.lineTo(cx + s * w * 0.04, y + eh * 0.75);
    g.closePath();
    g.fill();
  }
  // Badan, kepala, ekor.
  g.beginPath();
  g.moveTo(cx - w * 0.05, y + eh * 0.2);
  g.lineTo(cx + w * 0.05, y + eh * 0.2);
  g.lineTo(cx + w * 0.03, y + eh * 1.0);
  g.lineTo(cx, y + eh * 1.15);
  g.lineTo(cx - w * 0.03, y + eh * 1.0);
  g.closePath();
  g.fill();
  g.beginPath();
  g.arc(cx, y + eh * 0.1, eh * 0.18, 0, Math.PI * 2);
  g.fill();
  // Garis bulu sayap (warna badan menembus).
  g.strokeStyle = 'rgba(0,0,0,0.25)';
  g.lineWidth = Math.max(1, eh * 0.04);
  for (const s of [-1, 1]) for (let i = 1; i <= 4; i++) {
    const xx = cx + s * w * (0.08 + i * 0.07);
    g.beginPath();
    g.moveTo(xx, y + eh * 0.2);
    g.lineTo(xx, y + eh * 0.62);
    g.stroke();
  }
  // "APL" putih sangat tebal.
  g.fillStyle = color;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  let px = w * 0.42;
  const font = (p: number) => `900 ${p}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  g.font = font(px);
  const tw = g.measureText('APL').width;
  if (tw > w * 0.92) {
    px *= (w * 0.92) / tw;
    g.font = font(px);
  }
  const tx = cx - g.measureText('APL').width / 2;
  const base = y + eh * 1.3 + px * 0.78;
  g.fillText('APL', tx, base);
  // Kotak putih kecil di kanan atas L.
  const lx = tx + g.measureText('APL').width;
  g.fillRect(lx + px * 0.08, base - px * 0.66, px * 0.17, px * 0.17);
  g.restore();
}

/**
 * Logo CAI: huruf C, A, I putih geometris tebal. C berupa busur tebal dengan
 * celah miring di ujung atas, A tanpa palang mendatar — kaki kirinya tebal dan
 * miring, I batang tegak (foto kontainer CAI). Tinggi `h`, kiri atas (x, y).
 */
function drawCaiLogo(g: CanvasRenderingContext2D, x: number, y: number, h: number, color: string, body: string) {
  const t = h * 0.27; // tebal goresan
  g.save();
  g.fillStyle = color;
  // C: busur tebal setengah lingkaran yang dipanjangkan.
  const r = h / 2;
  const cx = x + r;
  g.beginPath();
  g.arc(cx, y + r, r, Math.PI * 0.5, Math.PI * 1.5);
  g.lineTo(cx + r * 0.75, y);
  g.lineTo(cx + r * 0.75, y + t);
  g.lineTo(cx, y + t);
  g.arc(cx, y + r, r - t, Math.PI * 1.5, Math.PI * 0.5, true);
  g.lineTo(cx + r * 0.75, y + h - t);
  g.lineTo(cx + r * 0.75, y + h);
  g.closePath();
  g.fill();
  // A: dua kaki — kiri tebal miring, kanan tegak; tanpa palang.
  const ax = cx + r * 0.95;
  g.beginPath();
  g.moveTo(ax, y + h);
  g.lineTo(ax + h * 0.42, y);
  g.lineTo(ax + h * 0.42 + t * 1.15, y);
  g.lineTo(ax + t * 1.15, y + h);
  g.closePath();
  g.fill();
  const rx = ax + h * 0.42 + t * 0.2;
  g.fillRect(rx + t * 0.95, y, t, h);
  // Potongan miring kecil di kaki kiri A (ciri logo).
  g.strokeStyle = body;
  g.lineWidth = Math.max(1, t * 0.18);
  g.beginPath();
  g.moveTo(ax + h * 0.12, y + h * 0.62);
  g.lineTo(ax + h * 0.12 + t * 1.3, y + h * 0.62);
  g.stroke();
  // I: batang tegak.
  g.fillStyle = color;
  g.fillRect(rx + t * 2.45, y, t, h);
  g.restore();
}

/**
 * BEACON: kotak biru berbingkai kuning di kiri atas dinding (±0,7 m dari tiang
 * kiri, ±0,25 m dari atas, ±1,2 × 0,6 m pada 20ft) — mercusuar putih di kiri,
 * sinar kuning bergaris di atas, "BEACON" putih serif dengan B besar (foto asli).
 */
function drawBeacon(g: CanvasRenderingContext2D, length: number, m: (v: number) => number) {
  const is40 = length > 9;
  const w = m(is40 ? 1.45 : 1.22), h = w * 0.48;
  const x = m(0.68), y = m(0.25);
  g.save();
  g.fillStyle = '#E8C33A';
  g.fillRect(x, y, w, h);
  const b = Math.max(1, h * 0.05);
  g.fillStyle = '#2342A0';
  g.fillRect(x + b, y + b, w - 2 * b, h - 2 * b);
  // Sinar kuning: beberapa garis menyebar dari puncak mercusuar ke kanan atas.
  const lx = x + w * 0.11, ly = y + h * 0.2;
  g.strokeStyle = '#F2D24A';
  for (let i = 0; i < 4; i++) {
    g.lineWidth = Math.max(1, h * (0.05 - i * 0.008));
    g.beginPath();
    g.moveTo(lx + w * 0.04, ly + h * 0.02);
    g.lineTo(x + w * 0.92, y + h * (0.14 + i * 0.07));
    g.stroke();
  }
  // Mercusuar putih (badan meruncing, lentera, kubah).
  g.fillStyle = '#FFFFFF';
  g.beginPath();
  g.moveTo(lx - w * 0.03, y + h * 0.86);
  g.lineTo(lx + w * 0.03, ly + h * 0.12);
  g.lineTo(lx + w * 0.07, ly + h * 0.12);
  g.lineTo(lx + w * 0.13, y + h * 0.86);
  g.closePath();
  g.fill();
  g.fillRect(lx + w * 0.015, ly - h * 0.02, w * 0.07, h * 0.12);
  g.beginPath();
  g.arc(lx + w * 0.05, ly - h * 0.02, w * 0.035, Math.PI, 0);
  g.fill();
  g.fillStyle = '#2342A0';
  for (const k of [0.45, 0.65]) g.fillRect(lx + w * 0.01, y + h * k, w * 0.09, h * 0.04);
  // "BEACON": B besar lalu EACON, serif putih.
  g.fillStyle = '#FFFFFF';
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  const base = y + h * 0.84;
  g.font = `700 ${h * 0.58}px Georgia, 'Times New Roman', serif`;
  const bx = x + w * 0.22;
  g.fillText('B', bx, base);
  const bw = g.measureText('B').width;
  g.font = `700 ${h * 0.42}px Georgia, 'Times New Roman', serif`;
  const avail = x + w * 0.95 - (bx + bw);
  const tw = g.measureText('EACON').width;
  g.save();
  g.translate(bx + bw, base);
  g.scale(Math.min(1.15, avail / tw), 1);
  g.fillText('EACON', 0, 0);
  g.restore();
  g.restore();
}

/**
 * DONG FANG: panel putih tegak dekat ujung kiri dinding (sesudah kolom kode
 * kontainer), dari ±15% sampai ±88% tinggi dinding. Di atasnya lumba-lumba biru
 * melompat di atas ombak dalam bingkai tipis, di bawahnya "D O N G" lalu
 * "F A N G" — huruf biru sans tebal bersusun tegak (foto kontainer asli).
 */
function drawDongFang(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  const pw = m(is40 ? 0.62 : 0.55);
  const px = m(is40 ? 1.4 : 0.95);
  const top = m(H * 0.14);
  const bottom = m(H * 0.9);
  g.save();
  g.fillStyle = '#F4F5F2';
  g.fillRect(px, top, pw, bottom - top);
  // Lumba-lumba di atas ombak, dalam bingkai tipis.
  const lw = pw * 0.78, lh = lw * 0.95;
  const lx = px + (pw - lw) / 2, ly = top + pw * 0.1;
  g.strokeStyle = color;
  g.lineWidth = Math.max(1, pw * 0.02);
  g.strokeRect(lx, ly, lw, lh);
  g.fillStyle = color;
  // Badan lumba-lumba: busur melengkung dari kiri bawah ke kanan atas.
  g.beginPath();
  g.moveTo(lx + lw * 0.18, ly + lh * 0.72);
  g.quadraticCurveTo(lx + lw * 0.3, ly + lh * 0.12, lx + lw * 0.8, ly + lh * 0.16);
  g.lineTo(lx + lw * 0.86, ly + lh * 0.1); // moncong
  g.lineTo(lx + lw * 0.84, ly + lh * 0.24);
  g.quadraticCurveTo(lx + lw * 0.42, ly + lh * 0.26, lx + lw * 0.3, ly + lh * 0.7);
  g.closePath();
  g.fill();
  // Sirip punggung & ekor.
  g.beginPath();
  g.moveTo(lx + lw * 0.48, ly + lh * 0.2);
  g.lineTo(lx + lw * 0.56, ly + lh * 0.02);
  g.lineTo(lx + lw * 0.6, ly + lh * 0.18);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(lx + lw * 0.22, ly + lh * 0.66);
  g.lineTo(lx + lw * 0.08, ly + lh * 0.78);
  g.lineTo(lx + lw * 0.3, ly + lh * 0.8);
  g.closePath();
  g.fill();
  // Ombak: dua garis bergelombang di bawah.
  for (const k of [0.84, 0.93]) {
    g.beginPath();
    for (let i = 0; i <= 12; i++) {
      const x = lx + lw * 0.06 + (lw * 0.88 * i) / 12;
      const y = ly + lh * k + Math.sin(i * 1.1) * lh * 0.03;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  // Huruf DONG / FANG bersusun tegak.
  const letters = ['D', 'O', 'N', 'G', '', 'F', 'A', 'N', 'G'];
  const t0 = ly + lh + pw * 0.16;
  const pitch = (bottom - pw * 0.08 - t0) / letters.length;
  const h = Math.min(pitch * 0.9, pw * 0.62);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `800 ${h}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  const cap = g.measureText('D').actualBoundingBoxAscent || h * 0.72;
  letters.forEach((ch, i) => {
    if (!ch) return;
    g.fillText(ch, px + pw / 2, t0 + i * pitch + (pitch - cap) / 2 + cap);
  });
  g.restore();
}

/**
 * SITC: "SITC" putih sangat tebal, miring, lebar, dengan garis tepi biru tua
 * yang sedikit bergeser ke kanan bawah (kesan timbul) — besar di tengah
 * dinding, sedikit ke kiri, seperti kontainer SITC aslinya.
 */
function drawSitc(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  const text = 'SITC';
  const wide = 1.3;
  let h = m(is40 ? 1.05 : 0.9);
  const font = (px: number) => `900 ${px}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  g.save();
  // Garis dasar DIATUR SEBELUM mengukur: ascent/descent diukur relatif ke
  // garis dasar yang aktif, dan konteks ini mewarisi 'middle'/'top' dari
  // gambar sebelumnya — tanpa ini tulisan naik ke atas tengah dinding.
  g.textBaseline = 'alphabetic';
  g.font = font(h);
  const avail = m(length - 2 * 0.6) * (is40 ? 0.5 : 0.66);
  let w = g.measureText(text).width * wide;
  if (w > avail) {
    h *= avail / w;
    g.font = font(h);
    w = g.measureText(text).width * wide;
  }
  const t = g.measureText(text);
  const cx = m(length * (is40 ? 0.44 : 0.5));
  const base = m(H * 0.53) + (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2;
  g.translate(cx - w / 2, base);
  g.transform(wide, 0, -0.22 * wide, 1, 0, 0);
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  // Garis tepi biru tua bergeser sedikit ke kanan bawah, lalu isian putih.
  g.strokeStyle = '#173C8C';
  g.lineWidth = Math.max(2, h * 0.09);
  g.strokeText(text, h * 0.035, h * 0.035);
  g.fillStyle = color;
  g.fillText(text, 0, 0);
  g.restore();
}

/**
 * SAMUDERA: bendera persegi bergaris merah-putih (lima pita, merah di atas dan
 * bawah) dengan huruf "S" serif hitam besar di atasnya, lalu tulisan
 * "SAMUDERA" serif hitam di kanannya — logo Samudera Indonesia di badan kuning.
 */
function drawSamudera(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  let fh = m(is40 ? 0.86 : 0.6);
  const font = (px: number) => `600 ${px}px Optima, Candara, 'Palatino Linotype', 'Book Antiqua', Georgia, serif`;
  const word = 'SAMUDERA';
  const layout = () => {
    g.font = font(fh * 0.95);
    const tw = g.measureText(word).width * 1.06;
    const fw = fh * 1.9;
    return { fw, tw, gap: fh * 0.35 };
  };
  let L0 = layout();
  const avail = m(length - 2 * 0.6) * (is40 ? 0.72 : 0.86);
  const total = () => L0.fw + L0.gap + L0.tw;
  if (total() > avail) {
    fh *= avail / total();
    L0 = layout();
  }
  const { fw, tw, gap } = L0;
  const x0 = m(length * (is40 ? 0.47 : 0.5)) - (fw + gap + tw) / 2;
  const cy = m(H * 0.48);
  const fy = cy - fh / 2;
  g.save();
  // Bendera: lima pita sama tebal, merah-putih-merah-putih-merah.
  const band = fh / 5;
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i % 2 === 0 ? '#D8232A' : '#FFFFFF';
    g.fillRect(x0, fy + i * band, fw, band + 0.5);
  }
  g.fillStyle = color;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'center';
  // "S" serif tebal, sedikit lebih tinggi dari bendera, agak ke kiri tengah.
  g.font = `700 ${fh * 1.25}px 'Times New Roman', Georgia, serif`;
  const s = g.measureText('S');
  g.fillText('S', x0 + fw * 0.45, cy + (s.actualBoundingBoxAscent - s.actualBoundingBoxDescent) / 2);
  // Tulisan merek, sedikit direnggangkan.
  g.font = font(fh * 0.95);
  g.textAlign = 'left';
  const t = g.measureText(word);
  const tb = cy + (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2;
  let x = x0 + fw + gap;
  const extra = (tw - t.width) / (word.length - 1);
  for (const ch of word) {
    g.fillText(ch, x, tb);
    x += g.measureText(ch).width + extra;
  }
  g.restore();
}

/**
 * Kotak putih logo KMTC: bendera biru (warna badan) berkibar dengan huruf K
 * putih dan tiang tipis miring di kiri. (bx, by) = pojok kiri atas, bs = sisi.
 * Dipakai di dinding samping dan di daun pintu kiri.
 */
function drawKmtcFlagBox(g: CanvasRenderingContext2D, bx: number, by: number, bs: number, body: string) {
  g.save();
  g.fillStyle = '#FFFFFF';
  g.fillRect(bx, by, bs, bs);
  const fx = (u: number) => bx + u * bs;
  const fy = (v: number) => by + v * bs;
  g.fillStyle = body;
  g.beginPath();
  g.moveTo(fx(0.22), fy(0.16));
  g.bezierCurveTo(fx(0.45), fy(0.1), fx(0.62), fy(0.3), fx(0.9), fy(0.2));
  g.lineTo(fx(0.86), fy(0.8));
  g.bezierCurveTo(fx(0.62), fy(0.9), fx(0.48), fy(0.7), fx(0.3), fy(0.8));
  g.closePath();
  g.fill();
  g.strokeStyle = body;
  g.lineWidth = Math.max(1, bs * 0.025);
  g.beginPath();
  g.moveTo(fx(0.2), fy(0.1));
  g.lineTo(fx(0.31), fy(0.95));
  g.stroke();
  g.fillStyle = '#FFFFFF';
  g.font = `900 ${bs * 0.42}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const kk = g.measureText('K');
  g.fillText('K', fx(0.57), fy(0.5) + (kk.actualBoundingBoxAscent - kk.actualBoundingBoxDescent) / 2);
  g.restore();
}

/**
 * Bendera Hamburg Süd: kain putih berkibar (tepi atas & bawah melengkung),
 * dua segitiga kiri & kanan berwarna badan sehingga tersisa motif diagonal
 * putih di atas dan bawah, dengan tiang tipis putih di kiri. (x, y) = pojok
 * kiri atas kotak bendera, w × h ukurannya.
 */
function drawHsdFlag(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, body: string) {
  const fx = (u: number) => x + u * w;
  const fy = (v: number) => y + v * h;
  g.save();
  // Kain berkibar.
  const cloth = new Path2D();
  cloth.moveTo(fx(0.06), fy(0.04));
  cloth.bezierCurveTo(fx(0.35), fy(-0.04), fx(0.62), fy(0.22), fx(1.0), fy(0.18));
  cloth.lineTo(fx(0.95), fy(0.74));
  cloth.bezierCurveTo(fx(0.6), fy(0.8), fx(0.4), fy(0.56), fx(0.12), fy(0.66));
  cloth.closePath();
  g.fillStyle = '#FFFFFF';
  g.fill(cloth);
  // Motif diagonal: segitiga kiri & kanan berwarna badan (di dalam kain).
  g.save();
  g.clip(cloth);
  g.fillStyle = body;
  const inset = 0.12;
  g.beginPath();
  g.moveTo(fx(0.06 + inset * 0.6), fy(0.1 + inset));
  g.lineTo(fx(0.5), fy(0.4));
  g.lineTo(fx(0.12 + inset * 0.6), fy(0.6 - inset * 0.4));
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(fx(0.98 - inset * 0.5), fy(0.24 + inset * 0.6));
  g.lineTo(fx(0.56), fy(0.44));
  g.lineTo(fx(0.94 - inset * 0.5), fy(0.68 - inset * 0.4));
  g.closePath();
  g.fill();
  g.restore();
  // Tiang tipis, sedikit miring seperti di logo.
  g.strokeStyle = '#FFFFFF';
  g.lineWidth = Math.max(1, w * 0.035);
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(fx(0.06), fy(0.02));
  g.lineTo(fx(0.3), fy(1.0));
  g.stroke();
  g.restore();
}

/**
 * HAMBURG SÜD: "HAMBURG" + bendera berkibar + "SÜD" putih, huruf humanis
 * tipis-sedang (gaya Optima), segaris di tengah badan merah-oranye — seperti
 * kontainer aslinya. Bendera lebih tinggi dari huruf, menjulur ke atas & bawah.
 */
function drawHamburgSud(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string, body: string) {
  const H = BOX.height;
  const is40 = length > 9;
  g.save();
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillStyle = color;
  const font = (px: number) => `500 ${px}px Optima, Candara, 'Segoe UI', 'Gill Sans', sans-serif`;
  // Optima di foto lebar & berjarak; huruf pengganti (Candara/Segoe) lebih
  // sempit, jadi direnggangkan mendatar supaya tulisan memenuhi ±80% dinding.
  const wide = 1.3;
  let h = m(is40 ? 0.62 : 0.5); // tinggi huruf kapital ≈ px * 0.72
  const measure = () => {
    g.font = font(h / 0.72);
    const wA = g.measureText('HAMBURG').width * wide;
    const wB = g.measureText('SÜD').width * wide;
    const fw = h * 2.1; // lebar bendera
    const gap = h * 0.1;
    return { wA, wB, fw, gap, total: wA + gap + fw + gap + wB };
  };
  let M = measure();
  const avail = m(length - 1.0) * (is40 ? 0.7 : 0.9);
  if (M.total > avail) {
    h *= avail / M.total;
    M = measure();
  }
  const left = m(length * 0.5) - M.total / 2;
  const base = m(H * 0.6);
  const text = (t: string, x: number) => {
    g.save();
    g.translate(x, base);
    g.scale(wide, 1);
    g.font = font(h / 0.72);
    g.fillStyle = color;
    g.fillText(t, 0, 0);
    g.restore();
  };
  text('HAMBURG', left);
  const flagX = left + M.wA + M.gap;
  drawHsdFlag(g, flagX, base - h * 1.6, M.fw, h * 2.2, body);
  text('SÜD', flagX + M.fw + M.gap);
  g.restore();
}

/**
 * KMTC LINE: kotak putih berisi bendera biru berkibar dengan huruf K putih dan
 * tiang di kiri, "www.ekmtc.com" kecil di bawahnya (kiri atas dinding), lalu
 * "KMTC" putih sangat tebal & lebar dengan "LINE" lebih kecil di kanannya,
 * segaris dasar, di tengah badan — seperti kontainer KMTC aslinya.
 */
function drawKmtc(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string, body: string) {
  const H = BOX.height;
  const is40 = length > 9;
  g.save();
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';

  // ---- kotak logo bendera (kiri atas)
  const bs = m(0.62);
  const bx = m(is40 ? 1.1 : 0.62);
  const by = m(H * 0.13);
  drawKmtcFlagBox(g, bx, by, bs, body);
  // Alamat web di bawah kotak.
  g.fillStyle = color;
  g.textAlign = 'left';
  g.font = `600 ${m(0.11)}px Arial, sans-serif`;
  g.fillText('www.ekmtc.com', bx - m(0.04), by + bs + m(0.16));

  // ---- "KMTC" + "LINE"
  const wide = 1.28;
  let h = m(is40 ? 0.74 : 0.64);
  const font = (px: number) => `900 ${px}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  const measure = () => {
    g.font = font(h);
    const wK = g.measureText('KMTC').width * wide;
    g.font = font(h * 0.46);
    const wL = g.measureText('LINE').width * wide * 1.08;
    return { wK, wL, gap: h * 0.06 };
  };
  let M = measure();
  const avail = m(length - 2 * 0.6) * (is40 ? 0.5 : 0.66);
  if (M.wK + M.gap + M.wL > avail) {
    h *= avail / (M.wK + M.gap + M.wL);
    M = measure();
  }
  const total = M.wK + M.gap + M.wL;
  const left = m(length * (is40 ? 0.52 : 0.5)) - total / 2;
  const base = m(H * 0.66);
  g.fillStyle = color;
  g.save();
  g.translate(left, base);
  g.scale(wide, 1);
  g.font = font(h);
  g.fillText('KMTC', 0, 0);
  g.restore();
  // "LINE" kecil, berjarak sedikit lebih renggang, segaris dasar.
  g.font = font(h * 0.46);
  let x = left + M.wK + M.gap;
  for (const ch of 'LINE') {
    g.save();
    g.translate(x, base);
    g.scale(wide, 1);
    g.fillText(ch, 0, 0);
    g.restore();
    x += g.measureText(ch).width * wide * 1.08;
  }
  g.restore();
}

/**
 * TEXTAINER: logo "tex" huruf kecil serif, di dinding samping BERSUSUN TEGAK
 * (t di atas, e, lalu x — tiap huruf tetap tegak) dekat ujung kiri, memenuhi
 * ±60% tinggi dinding, seperti kontainer Textainer aslinya.
 */
function drawTex(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  const letters = ['t', 'e', 'x'];
  const pitch = m((H * 0.6) / letters.length);
  g.save();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `500 ${pitch * 1.25}px Georgia, 'Times New Roman', serif`;
  // Paling kiri dinding, tepat di sebelah tiang sudut.
  const cx = m(0.9);
  // Garis dasar tiap huruf: kotak huruf kecil (tinggi x) jatuh di tengah
  // pitch-nya; "t" yang lebih tinggi menjulur ke atas, seperti logonya.
  const xh = g.measureText('x').actualBoundingBoxAscent || pitch * 0.6;
  const top = m(H * 0.22);
  letters.forEach((ch, i) => g.fillText(ch, cx, top + i * pitch + (pitch + xh) / 2));
  g.restore();
}

/**
 * Bendera Temas berkibar: tiang emas miring di kiri, kain tiga pita (merah,
 * putih, biru) yang bergelombang, dan lambang bundar putih bercincin emas
 * dengan huruf E emas di tengahnya. (x, y) = pojok kiri atas, w × h = kain.
 */
function drawTemasFlag(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  // Tepi atas & bawah kain sebagai kurva Bézier kubik; pita = interpolasi.
  const top = [
    [x + w * 0.08, y + h * 0.04],
    [x + w * 0.4, y - h * 0.18],
    [x + w * 0.62, y + h * 0.32],
    [x + w * 1.0, y + h * 0.12],
  ];
  const bot = [
    [x + w * 0.24, y + h * 0.86],
    [x + w * 0.52, y + h * 0.66],
    [x + w * 0.72, y + h * 1.14],
    [x + w * 1.02, y + h * 0.95],
  ];
  const lerp = (t: number) => top.map((p, i) => [p[0] + (bot[i][0] - p[0]) * t, p[1] + (bot[i][1] - p[1]) * t]);
  const band = (t0: number, t1: number, color: string) => {
    const a = lerp(t0);
    const b = lerp(t1);
    g.beginPath();
    g.moveTo(a[0][0], a[0][1]);
    g.bezierCurveTo(a[1][0], a[1][1], a[2][0], a[2][1], a[3][0], a[3][1]);
    g.lineTo(b[3][0], b[3][1]);
    g.bezierCurveTo(b[2][0], b[2][1], b[1][0], b[1][1], b[0][0], b[0][1]);
    g.closePath();
    g.fillStyle = color;
    g.fill();
  };
  band(0, 0.42, '#E2262B');
  band(0.4, 0.6, '#FFFFFF');
  band(0.58, 1, '#24408F');
  // Tiang emas + kenop di puncaknya.
  g.strokeStyle = '#C99A2E';
  g.lineCap = 'round';
  g.lineWidth = Math.max(1.5, w * 0.045);
  g.beginPath();
  g.moveTo(x + w * 0.02, y - h * 0.08);
  g.lineTo(x + w * 0.34, y + h * 1.35);
  g.stroke();
  g.fillStyle = '#C99A2E';
  g.beginPath();
  g.arc(x + w * 0.015, y - h * 0.1, w * 0.045, 0, Math.PI * 2);
  g.fill();
  // Lambang di tengah kain.
  const cx = x + w * 0.55;
  const cy = y + h * 0.5;
  const r = h * 0.3;
  g.fillStyle = '#FFFFFF';
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = Math.max(1, r * 0.2);
  g.stroke();
  g.fillStyle = '#C99A2E';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `700 ${r * 1.35}px Georgia, 'Times New Roman', serif`;
  const e = g.measureText('E');
  g.fillText('E', cx, cy + (e.actualBoundingBoxAscent - e.actualBoundingBoxDescent) / 2);
}

/**
 * TEMAS LINE: "TEMAS" putih tebal miring + "LINE" lebih kecil di tengah
 * dinding, bendera berkibar di atasnya (sedikit ke kanan dari awal tulisan),
 * dan "www.temasline.com" kecil di kiri atas — seperti kontainer Temas asli.
 */
function drawTemas(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const H = BOX.height;
  const is40 = length > 9;
  const k = is40 ? 1.15 : 1;
  const big = m(0.62 * k);
  const small = big * 0.62;
  const fontBig = `italic 900 ${big}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  const fontSmall = `italic 800 ${small}px 'Arial Black', 'Segoe UI Black', Arial, sans-serif`;
  g.save();
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.font = fontBig;
  const wT = g.measureText('TEMAS').width;
  const gap = big * 0.3;
  g.font = fontSmall;
  const wL = g.measureText('LINE').width;
  const tw = wT + gap + wL;
  const left = m(length * (is40 ? 0.42 : 0.49)) - tw / 2;
  const base = m(H * 0.68);
  g.fillStyle = color;
  g.font = fontBig;
  g.fillText('TEMAS', left, base);
  g.font = fontSmall;
  g.fillText('LINE', left + wT + gap, base);
  // Bendera di atas tulisan, mulai ±36% lebar tulisan.
  // Ukuran bendera tetap di 40ft (tulisannya saja yang membesar) supaya
  // tiangnya tidak menyentuh huruf.
  drawTemasFlag(g, left + tw * 0.36, m(H * (is40 ? 0.1 : 0.14)), m(0.95), m(0.6));
  // Alamat web kecil di kiri atas.
  g.fillStyle = color;
  g.font = `600 ${m(0.1)}px Arial, sans-serif`;
  g.textAlign = 'left';
  g.fillText('www.temasline.com', Math.max(m(0.45), left - m(0.7)), m(H * 0.18));
  g.restore();
}

/**
 * Lambang bulat CTP di puncak pita: cincin navy dengan sapuan biru di
 * dalamnya (versi sederhana dari foto; bentuk resminya belum ada berkasnya).
 */
function drawCtpEmblem(g: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const r = size / 2;
  g.save();
  g.strokeStyle = '#1E2F6E';
  g.lineWidth = r * 0.16;
  g.beginPath();
  g.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
  g.stroke();
  // Sapuan: bulan sabit biru, terbuka ke kanan.
  g.fillStyle = '#2E6FC2';
  g.beginPath();
  g.arc(cx, cy, r * 0.62, Math.PI * 0.25, Math.PI * 1.75);
  g.arc(cx + r * 0.22, cy, r * 0.42, Math.PI * 1.6, Math.PI * 0.4, true);
  g.closePath();
  g.fill();
  g.restore();
}

/**
 * SEACO: "seaco" kuning, huruf kecil tebal membulat, di kiri atas dinding —
 * seperti foto kontainer asli (nomornya di kanan atas tetap).
 */
/**
 * `o`: varian lain logo yang sama — reefer Seaco memakai "seaco" MERAH yang
 * lebih besar di badan putih (foto reefer Seaco). Ukuran & posisi dalam meter.
 */
function drawSeaco(
  g: CanvasRenderingContext2D,
  length: number,
  m: (v: number) => number,
  o?: { color: string; px: number; x: number; y: number },
) {
  const is40 = length > 9;
  g.save();
  g.fillStyle = o?.color ?? '#F2C200';
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  // Tinggi huruf kecil (x-height) ±0,2 m di 20ft, sedikit lebih besar di 40ft.
  const px = m(o?.px ?? (is40 ? 0.52 : 0.46));
  g.font = `800 ${px}px 'Arial Rounded MT Bold', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  g.fillText('seaco', m(o?.x ?? (is40 ? 0.75 : 0.55)), m(o?.y ?? 0.42) + px * 0.72);
  g.restore();
}

/**
 * MERATUS: tulisan putih tebal melebar di pita atas dinding, agak ke kiri,
 * diikuti simbol roda (cincin balok kecil) — seperti foto kontainer asli.
 */
function drawMeratusTop(g: CanvasRenderingContext2D, length: number, m: (v: number) => number, color: string) {
  const is40 = length > 9;
  const h = m(is40 ? 0.3 : 0.26);
  const spacing = h * 0.05;
  const tw = brandWidth(g, 'MERATUS', h, spacing);
  const r = h * 0.48;
  const gap = h * 0.22;
  const total = tw + gap + 2 * r;
  const cx = m(length * (is40 ? 0.3 : 0.38));
  const x = cx - total / 2;
  const cy = m(0.5);
  drawBrand(g, 'MERATUS', color, x, cy + h * 0.04, h, spacing);
  // Simbol roda: 8 balok kecil mengelilingi pusat, bergantian maju-mundur.
  const sx = x + tw + gap + r;
  const sy = cy - h * 0.12;
  g.save();
  g.fillStyle = color;
  for (let i = 0; i < 8; i++) {
    g.save();
    g.translate(sx, sy);
    g.rotate((i * Math.PI) / 4);
    const out = i % 2 === 0 ? r * 0.62 : r * 0.5;
    g.fillRect(-r * 0.17, -out - r * 0.2, r * 0.34, r * 0.4);
    g.restore();
  }
  g.restore();
}

function drawMarkings(
  length: number,
  A: Atlas,
  liv: Livery,
): { canvas: HTMLCanvasElement; zones: CodeZone[]; pending: PendingLogo[] } {
  const zones: CodeZone[] = [];
  const pending: PendingLogo[] = [];
  const cv = document.createElement('canvas');
  cv.width = A.w;
  cv.height = A.h;
  const g = cv.getContext('2d')!;
  g.clearRect(0, 0, A.w, A.h);
  const INK = liv.textColor;
  g.fillStyle = INK;
  g.strokeStyle = INK;
  g.textBaseline = 'top';

  const is40 = length > 9;
  const H = BOX.height;

  // ---- dinding samping (meter → px). Kiri kanvas = ujung depan, kanan = pintu.
  const k = A.w / length;
  const m = (v: number) => v * k;

  // Kode pemilik kecil di kanan atas, dekat ujung pintu.
  const codeH = m(0.11);
  const right = m(length - 0.4);
  drawCode(g, zones, right, m(0.28), codeH, true);
  addZone(zones, right, m(0.28) + codeH * 1.4, codeH, MAP.iso, 'right');

  // Logo + teks merek dari livery (Maersk: bintang teal + MAERSK hitam).
  // Diperkecil otomatis bila tidak muat: kontainer 20ft hanya 6 m.
  drawSideBrand(g, liv, length, m, pending, zones);

  // Marka kecil kiri bawah.
  g.fillStyle = INK;
  g.font = `bold ${m(0.05)}px ${NARROW}`;
  // Digeser ke kanan pita bila ada tata letak khusus (pita SPIL di kiri).
  const acepX = SIDE_LAYOUT[liv.code]?.endsWith('stripe') ? m(SPIL_STRIPE.fromLeft + SPIL_STRIPE.w + 0.3) : m(0.4);
  g.fillText(`ACEP DK-ML-${is40 ? '40' : '20'}-2209`, acepX, m(H - 0.42));

  // ---- muka pintu (kiri kanvas = +Z, dilihat dari belakang)
  const W = BOX.width;
  const dx = (zFromLeft: number) => (zFromLeft / W) * A.doorW;
  const dy = (mFromTop: number) => A.side + (mFromTop / H) * A.doorH;
  const ds = (v: number) => (v / H) * A.doorH;

  // Daun kanan, atas: kode pemilik & ukuran-jenis.
  g.fillStyle = INK;
  g.strokeStyle = INK;
  const dc = drawCode(g, zones, dx(1.36), dy(0.4), ds(0.11), false);
  addZone(zones, dc.x0 + ds(0.42), dy(0.56), ds(0.11), MAP.iso);

  // Daun kanan, di bawah pita atas: tabel berat.
  const rows: [string, string, string][] = is40
    ? [
        ['GROSS WT', '67.200', '30.480'],
        ['PAYLOAD', '58.930', '26.730'],
        ['TARE WT', '8.270', '3.750'],
        ['CUBE', '2.390', '67.7'],
      ]
    : [
        ['GROSS WT', '67.200', '30.480'],
        ['PAYLOAD', '62.280', '28.250'],
        ['TARE WT', '4.920', '2.230'],
        ['CUBE', '1.172', '33.2'],
      ];
  drawWeightTable(g, rows, dx(1.4), dx(1.86), dx(2.16), dy(1.12), ds(0.052), ds(0.07));

  // Daun kanan, bawah: stiker oranye (wajik) dan segitiga kuning.
  const dcx = dx(1.62);
  const dcy = dy(1.86);
  const dr = ds(0.12);
  g.beginPath();
  g.moveTo(dcx, dcy - dr);
  g.lineTo(dcx + dr, dcy);
  g.lineTo(dcx, dcy + dr);
  g.lineTo(dcx - dr, dcy);
  g.closePath();
  g.fillStyle = '#e8891c';
  g.fill();
  g.fillStyle = '#6b3a08';
  for (let i = 0; i < 3; i++) g.fillRect(dcx - dr * 0.45, dcy - dr * 0.2 + i * dr * 0.18, dr * 0.9, dr * 0.07);
  const tcx = dx(2.02);
  const tcy = dy(2.02);
  const tr = ds(0.11);
  g.beginPath();
  g.moveTo(tcx, tcy - tr);
  g.lineTo(tcx + tr * 1.05, tcy + tr * 0.75);
  g.lineTo(tcx - tr * 1.05, tcy + tr * 0.75);
  g.closePath();
  g.fillStyle = INK;
  g.fill();
  g.beginPath();
  g.moveTo(tcx, tcy - tr * 0.72);
  g.lineTo(tcx + tr * 0.8, tcy + tr * 0.6);
  g.lineTo(tcx - tr * 0.8, tcy + tr * 0.6);
  g.closePath();
  g.fillStyle = '#f2c21b';
  g.fill();

  // Daun kiri, bawah: plat CSC (logam abu-abu bergaris).
  const px = dx(0.32);
  const py = dy(1.72);
  g.fillStyle = '#b9bcbe';
  g.fillRect(px, py, ds(0.22), ds(0.28));
  g.strokeStyle = '#55595c';
  g.lineWidth = Math.max(1, ds(0.006));
  g.strokeRect(px, py, ds(0.22), ds(0.28));
  g.fillStyle = '#4a4e51';
  for (let i = 0; i < 9; i++) g.fillRect(px + ds(0.02), py + ds(0.03 + i * 0.027), ds(i % 3 === 0 ? 0.18 : 0.13), ds(0.007));

  // Daun kiri, atas: logo merek di pintu (Textainer: "tex" serif putih;
  // KMTC: kotak bendera K).
  if (DOOR_FLAG[liv.code] === 'kmtc') {
    const s = ds(0.42);
    drawKmtcFlagBox(g, dx(0.36), dy(0.3), s, liv.bodyColor);
  }
  if (DOOR_FLAG[liv.code] === 'bluesky') {
    // Blue Sky: lingkaran di daun kiri, setinggi nomor kontainer (foto asli).
    drawBlueSky(g, dx(0.4), dy(0.62), ds(0.2));
  }
  if (DOOR_FLAG[liv.code] === 'apl') {
    // APL: elang + "APL" kecil di daun kiri atas (foto asli).
    drawAplLogo(g, dx(0.16), dy(0.32), ds(0.5), liv.textColor);
  }
  if (DOOR_FLAG[liv.code] === 'cai') {
    // CAI: logo putih kecil di daun kiri, sepertiga atas (foto asli).
    drawCaiLogo(g, dx(0.2), dy(0.58), ds(0.22), liv.textColor, liv.bodyColor);
  }
  if (DOOR_FLAG[liv.code] === 'hsd') {
    // Hamburg Süd: bendera berkibar di daun kiri atas (foto asli).
    drawHsdFlag(g, dx(0.3), dy(0.26), ds(0.48), ds(0.5), liv.bodyColor);
  }
  if (DOOR_FLAG[liv.code] === 'ues') {
    // UES: "UES" stensil miring + nama perusahaan kecil di kiri atas pintu (foto asli).
    drawUesDoor(g, dx(0.58), dy(0.55), ds(1), liv.textColor);
  }
  const doorLogo = DOOR_LOGO[liv.code];
  if (doorLogo) {
    g.save();
    g.fillStyle = INK;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.font = `${doorLogo.weight} ${ds(doorLogo.px)}px ${doorLogo.font}`;
    g.fillText(doorLogo.text, dx(0.58), dy(0.68));
    g.restore();
  }

  return { canvas: cv, zones, pending };
}

// --- peta cat ---------------------------------------------------------------

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let paintMapCache: { tex: THREE.Texture; normal: THREE.Texture; mean: number } | null = null;

/**
 * Peta cat: belang lembut berskala besar (cat yang memudar tidak rata), debu
 * tipis di dasar, sedikit karat di tepi bawah. Plus normal map halus
 * ("kulit jeruk" cat industri) supaya sorotannya tidak rata seperti plastik.
 */
export function paintMaps() {
  if (paintMapCache) return paintMapCache;
  const N = 512;
  const r = rng(11);

  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  g.fillStyle = 'rgb(240,240,239)';
  g.fillRect(0, 0, N, N);
  for (let i = 0; i < 26; i++) {
    const x = r() * N;
    const y = r() * N;
    const rad = N * (0.1 + r() * 0.25);
    const v = 222 + r() * 30;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, `rgba(${v},${v},${v},0.35)`);
    grad.addColorStop(1, `rgba(${v},${v},${v},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, N, N);
  }
  for (let i = 0; i < 24; i++) {
    const x = r() * N;
    const len = N * (0.1 + r() * 0.4);
    const grad = g.createLinearGradient(0, 0, 0, len);
    grad.addColorStop(0, 'rgba(110,110,104,0.08)');
    grad.addColorStop(1, 'rgba(110,110,104,0)');
    g.fillStyle = grad;
    g.fillRect(x, 0, 2 + r() * 5, len);
  }
  for (let i = 0; i < 60; i++) {
    const y = N * (1 - Math.pow(r(), 3) * 0.6);
    g.fillStyle = `rgba(${125 + r() * 35},${82 + r() * 18},${58 + r() * 12},${0.15 + r() * 0.25})`;
    g.beginPath();
    g.ellipse(r() * N, y, 0.8 + r() * 2.5, 0.8 + r() * 2, 0, 0, Math.PI * 2);
    g.fill();
  }
  const base = g.createLinearGradient(0, N * 0.88, 0, N);
  base.addColorStop(0, 'rgba(105,98,86,0)');
  base.addColorStop(1, 'rgba(105,98,86,0.22)');
  g.fillStyle = base;
  g.fillRect(0, N * 0.88, N, N * 0.12);

  const d = g.getImageData(0, 0, N, N).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 16) sum += 0.2126 * SRGB_LIN[d[i]] + 0.7152 * SRGB_LIN[d[i + 1]] + 0.0722 * SRGB_LIN[d[i + 2]];
  const mean = sum / (d.length / 16);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  // 4 (bukan 8/16): di GPU terintegrasi tiap tingkat anisotropi menambah
  // sampel per piksel, dan di kejauhan bedanya tidak terlihat.
  tex.anisotropy = 4;

  // Bump: derau halus.
  const B = 256;
  const bc = document.createElement('canvas');
  bc.width = bc.height = B;
  const bg = bc.getContext('2d')!;
  const img = bg.createImageData(B, B);
  for (let i = 0; i < B * B; i++) {
    const v = 118 + r() * 20;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  bg.putImageData(img, 0, 0);
  bg.filter = 'blur(1px)';
  bg.drawImage(bc, 0, 0);
  // Tinggi → normal map ruang-tangen (Sobel, tepi membungkus karena
  // teksturnya diulang). Hasilnya sama dengan bump map tetapi shader cukup
  // satu sampel tekstur, bukan tiga.
  const hd = bg.getImageData(0, 0, B, B).data;
  const hAt = (x: number, y: number) => hd[(((y + B) % B) * B + ((x + B) % B)) * 4] / 255;
  const nc = document.createElement('canvas');
  nc.width = nc.height = B;
  const ng = nc.getContext('2d')!;
  const nimg = ng.createImageData(B, B);
  const GAIN = 6;
  for (let y = 0; y < B; y++) {
    for (let x = 0; x < B; x++) {
      const dx = (hAt(x + 1, y) - hAt(x - 1, y)) * GAIN;
      const dy = (hAt(x, y + 1) - hAt(x, y - 1)) * GAIN;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * B + x) * 4;
      nimg.data[o] = Math.round((-dx / len) * 127.5 + 127.5);
      nimg.data[o + 1] = Math.round((dy / len) * 127.5 + 127.5);
      nimg.data[o + 2] = Math.round((1 / len) * 127.5 + 127.5);
      nimg.data[o + 3] = 255;
    }
  }
  ng.putImageData(nimg, 0, 0);
  const normal = new THREE.CanvasTexture(nc);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(6, 3);

  paintMapCache = { tex, normal, mean };
  return paintMapCache;
}

// --- geometri ---------------------------------------------------------------


/** Ukuran rangka ISO yang dipakai bersama GP dan reefer realistis. */
export const FRAME = { CAST: { x: 0.178, y: 0.118, z: 0.162 }, RAIL_B: 0.16, RAIL_T: 0.1, POST: 0.16 } as const;

/**
 * Tingkat detail geometri.
 * - 'yard': dipakai InstancedMesh lapangan — ratusan kontainer, kebanyakan
 *   puluhan meter dari kamera. Tikungan gelombang tidak dibulatkan, tanpa
 *   penyok, batang bersegmen lebih sedikit, tanpa normal map. Di jarak itu
 *   tiap segitiga lebih kecil dari satu piksel, dan GPU membayar per segitiga
 *   (bukan per piksel): separuh segitiga = hampir separuh waktu frame.
 * - 'inspect': jendela detail, satu kontainer memenuhi layar — semua detail.
 */
export type Quality = 'yard' | 'inspect';

export type DoorOpts = {
  /** Pita panel tekan horizontal (GP); reefer berpintu rata. */
  ribs: boolean;
  /** Tinggi gagang batang kunci (m, dari tengah kontainer). */
  handleY: number;
  /** Tinggi kotak segel. */
  sealY: number;
  /** Detail penuh (segmen batang); default ya. */
  hi?: boolean;
  /**
   * Penampung bagian logam galvanis (batang kunci, gagang, cam keeper,
   * pemandu). Tanpa ini bagian itu ikut dicat warna badan.
   */
  metal?: THREE.BufferGeometry[];
};

/**
 * Ujung pintu (+X): daun pintu bermarka (atlas area pintu), karet hitam
 * keliling bukaan, 4 batang kunci dengan cam keeper, gagang, kotak segel,
 * engsel blade, header & sill.
 */
export function addDoorEnd(
  paint: THREE.BufferGeometry[],
  dark: THREE.BufferGeometry[],
  L: number,
  dUv: (u01: number, t01: number) => Vec2,
  o: DoorOpts,
) {
  const H = BOX.height;
  const W = BOX.width;
  const hx = L / 2;
  const hy = H / 2;
  const hz = W / 2;
  const { POST } = FRAME;
  const X = new THREE.Vector3(1, 0, 0);
  const Z = new THREE.Vector3(0, 0, 1);
  // ---- ujung pintu (+X) — mengikuti foto acuan: daun berpanel tekan
  // horizontal, karet hitam keliling bukaan, 4 batang kunci, engsel blade.
  const hi = o.hi ?? true;
  const doorX = hx - 0.075; // muka luar daun
  const dy0 = -hy + 0.17;
  const dy1 = hy - 0.21;
  const dMid = (dy0 + dy1) / 2;
  const gz = hz - POST; // tepi bukaan
  // Karet pintu: keliling bukaan dan di antara kedua daun.
  for (const ez of [1, -1]) dark.push(box(0.03, dy1 - dy0 + 0.05, 0.04, doorX - 0.022, dMid, ez * (gz - 0.02)));
  dark.push(box(0.03, 0.04, 2 * gz, doorX - 0.022, dy1 + 0.005, 0));
  dark.push(box(0.03, 0.04, 2 * gz, doorX - 0.022, dy0 - 0.005, 0));
  dark.push(box(0.03, dy1 - dy0, 0.04, doorX - 0.016, dMid, 0));
  const span = dy1 - dy0;
  const yAt = (fromBottom: number) => dy0 + span * fromBottom;
  for (const leaf of [1, -1]) {
    const a = leaf > 0 ? 0.022 : -gz + 0.042;
    const b = leaf > 0 ? gz - 0.042 : -0.022;
    const zc = (a + b) / 2;
    const zw = b - a;
    // Pelat daun.
    paint.push(rbox(0.02, span - 0.03, zw, doorX - 0.014, dMid, zc, 0.006));
    // Muka pelat bermarka, 4 mm di depan balok pelat.
    const u = (sz: number) => (hz - sz) / W; // kanan = -Z
    const flat: P[] = [
      { s: a, off: 0, ns: 0, no: 1 },
      { s: b, off: 0, ns: 0, no: 1 },
    ];
    paint.push(
      sheet({
        pts: flat,
        t0: dy0 + 0.02,
        t1: dy1 - 0.02,
        tSeg: 1,
        at: (sz, t, off) => [doorX + off, t, sz],
        uv: (sz, t) => [u(sz), (t + hy) / H],
        decal: (sz, t) => dUv(u(sz), (t + hy) / H),
        sAxis: Z,
        outward: X,
      }),
    );
    // Bingkai panel tekan dan dua pita horizontal (atas & bawah tengah).
    const rib = (y: number, h: number) => paint.push(box(0.012, h, zw - 0.07, doorX + 0.004, y, zc));
    rib(dy1 - 0.06, 0.035);
    rib(dy0 + 0.06, 0.035);
    if (o.ribs) for (const f of [0.6, 0.67, 0.36, 0.43]) rib(yAt(f), 0.03);
    for (const ez of [a + 0.035, b - 0.035]) paint.push(box(0.012, span - 0.1, 0.035, doorX + 0.004, dMid, ez));
    // Engsel blade di tepi luar, lima per daun.
    for (const f of [0.06, 0.28, 0.5, 0.72, 0.94]) {
      const y = yAt(f);
      const zh = leaf * (gz - 0.005);
      paint.push(box(0.026, 0.075, 0.15, doorX + 0.006, y, zh - leaf * 0.07));
      paint.push(rod(0.02, 0.11, doorX + 0.014, y, zh + leaf * 0.012, 'y', hi ? 8 : 5));
    }
    // Dua batang kunci per daun — logam galvanis (silver), bukan cat badan,
    // seperti kontainer sungguhan.
    const metal = o.metal ?? paint;
    for (const zr of [0.24, 0.74]) {
      const z = leaf * zr;
      const rx = doorX + 0.034;
      metal.push(rod(0.022, H - 0.2, rx, 0, z, 'y', hi ? 12 : 7));
      // Cam keeper atas & bawah (dibaut ke header/sill) dan cam di ujung batang.
      metal.push(box(0.05, 0.085, 0.085, rx - 0.006, hy - 0.115, z));
      metal.push(box(0.05, 0.085, 0.085, rx - 0.006, -hy + 0.105, z));
      dark.push(rod(0.012, 0.09, rx + 0.022, hy - 0.115, z, 'z', hi ? 6 : 4));
      dark.push(rod(0.012, 0.09, rx + 0.022, -hy + 0.105, z, 'z', hi ? 6 : 4));
      // Pemandu batang.
      for (const gy of [0.72, 0.2, -0.55, -0.92]) metal.push(box(0.04, 0.06, 0.07, rx - 0.012, gy, z));
      // Gagang horizontal di bawah tengah, ke arah yang sama untuk satu daun.
      const dir = -leaf;
      const hy0 = o.handleY;
      metal.push(box(0.035, 0.07, 0.06, rx + 0.012, hy0, z));
      metal.push(rod(0.014, 0.3, rx + 0.032, hy0, z + dir * 0.15, 'z', hi ? 8 : 5));
      metal.push(box(0.03, 0.06, 0.04, rx + 0.02, hy0, z + dir * 0.3));
    }
  }
  // Kotak segel di tepi daun kanan (dilihat dari belakang = -Z), setinggi gagang.
  paint.push(rbox(0.05, 0.13, 0.09, doorX + 0.03, o.sealY, -0.06, 0.01));
  // Header & sill.
  paint.push(rbox(0.13, 0.2, W - 2 * POST, hx - 0.065, hy - 0.1, 0));
  paint.push(rbox(0.13, 0.17, W - 2 * POST, hx - 0.065, -hy + 0.085, 0));

}

/** Rel samping, kantong forklift (20ft, opsional), tiang sudut, corner casting. */
export function addFrame(
  paint: THREE.BufferGeometry[],
  dark: THREE.BufferGeometry[],
  L: number,
  forklift: boolean,
) {
  const H = BOX.height;
  const hx = L / 2;
  const hy = H / 2;
  const hz = BOX.width / 2;
  const { CAST, RAIL_B, RAIL_T, POST } = FRAME;
  // ---- rel samping + kantong forklift
  for (const side of [1, -1]) {
    paint.push(rbox(L - 2 * CAST.x + 0.02, RAIL_B, 0.11, 0, -hy + RAIL_B / 2, side * (hz - 0.065), 0.014));
    paint.push(rbox(L - 2 * CAST.x + 0.02, RAIL_T, RAIL_T, 0, hy - RAIL_T / 2, side * (hz - 0.06), 0.016));
    if (forklift && L < 9) {
      for (const fx of [-1.025, 1.025]) {
        paint.push(box(0.42, 0.13, 0.02, fx, -hy + 0.075, side * (hz - 0.004)));
        dark.push(box(0.35, 0.09, 0.004, fx, -hy + 0.072, side * (hz + 0.007)));
      }
    }
  }

  // ---- tiang sudut & corner casting
  for (const ex of [1, -1]) {
    for (const ez of [1, -1]) {
      const px = ex * (hx - POST / 2 - 0.004);
      const pz = ez * (hz - POST / 2 - 0.004);
      paint.push(rbox(POST, H - 2 * CAST.y + 0.01, POST, px, 0, pz, 0.018));
      for (const ey of [1, -1]) {
        const cx = ex * (hx - CAST.x / 2);
        const cy = ey * (hy - CAST.y / 2);
        const cz = ez * (hz - CAST.z / 2);
        paint.push(rbox(CAST.x, CAST.y, CAST.z, cx, cy, cz, 0.012));
        // Lubang lonjong (dibuat sebagai cekungan gelap).
        dark.push(box(0.1, 0.05, 0.006, cx, cy, ez * (hz + 0.0015)));
        dark.push(box(0.006, 0.05, 0.07, ex * (hx + 0.0015), cy, cz));
        dark.push(box(0.11, 0.006, 0.06, cx, ey * (hy + 0.0015), cz));
      }
    }
  }

}

type Geo = {
  paint: THREE.BufferGeometry;
  dark: THREE.BufferGeometry;
  metal: THREE.BufferGeometry;
  /** Open top saja: terpal biru penutup atap. */
  tarp: THREE.BufferGeometry | null;
  atlas: Atlas;
};

/**
 * Logam galvanis pintu (batang kunci, gagang): satu material bersama untuk
 * semua kontainer realistis. Mengilap dan sedikit kebiruan seperti baja
 * berlapis seng.
 */
let doorMetalMat: THREE.MeshPhongMaterial | null = null;
export function doorMetalMaterial() {
  doorMetalMat ??= new THREE.MeshPhongMaterial({
    color: new THREE.Color('#BFC4C9'),
    shininess: 70,
    specular: new THREE.Color('#9da4ab'),
  });
  return doorMetalMat;
}

const geoCache = new Map<string, Geo>();

function buildGeometry(L: number, q: Quality = 'yard', openTop = false): Geo {
  const cached = geoCache.get(`${L}|${q}|${openTop}`);
  if (cached) return cached;
  const hi = q === 'inspect';
  const rounds = hi ? 1 : 0;
  const tSeg = hi ? 2 : 1;
  const H = BOX.height;
  const W = BOX.width;
  const hx = L / 2;
  const hy = H / 2;
  const hz = W / 2;
  const A = atlasFor(L);
  const sUv = sideUv(A);
  const dUv = doorUv(A);
  const X = new THREE.Vector3(1, 0, 0);
  const Y = new THREE.Vector3(0, 1, 0);
  const Z = new THREE.Vector3(0, 0, 1);

  const paint: THREE.BufferGeometry[] = [];
  const dark: THREE.BufferGeometry[] = [];

  const { CAST, RAIL_B, RAIL_T, POST } = FRAME;
  const PITCH = 0.278;
  const DEPTH = 0.036;

  // Penyok halus: gelombang panjang + sedikit acak per panel, nol di tepi.
  const dentFor = (span: number, seed: number, amp: number) => (s: number, t: number) => {
    const u = s / span;
    return (
      -amp *
      Math.sin(Math.PI * Math.min(1, Math.max(0, t))) *
      (0.6 * Math.sin(u * 7.1 + seed) + 0.4 * Math.sin(u * 17.3 + seed * 2.3))
    );
  };

  // ---- dinding samping
  const wy0 = -hy + RAIL_B;
  const wy1 = hy - RAIL_T;
  const sidePts = corrugation(-hx + POST, hx - POST, PITCH, DEPTH, rounds);
  for (const side of [1, -1]) {
    const zIn = side * (hz - 0.02 - DEPTH);
    const dent = dentFor(L, side > 0 ? 1.3 : 4.1, 0.006);
    const dentT = (s: number, t: number) => dent(s, (t - wy0) / (wy1 - wy0));
    const at = (lift: number) => (s: number, t: number, off: number): Vec3 => [s, t, zIn + side * (off + lift)];
    const u = (s: number) => (side > 0 ? (s + hx) / L : (hx - s) / L);
    const out = new THREE.Vector3(0, 0, side);
    const base = { pts: sidePts, t0: wy0, t1: wy1, tSeg, sAxis: X, outward: out, dent: hi ? dentT : undefined };
    // Marka dicampur LANGSUNG ke cat dinding di shader (lihat paintMaterial),
    // bukan lapisan kedua di depannya. Lapisan terpisah + alphaTest dulu pecah
    // di lereng gelombang: garis putih dan takik pada tulisan MAERSK.
    paint.push(
      sheet({
        ...base,
        at: at(0),
        uv: (s, t) => [u(s), (t + hy) / H],
        decal: (s, t) => sUv(u(s), (t + hy) / H),
      }),
    );

    // Ventilasi: dua di tiap sisi, dekat rel atas di kedua ujung.
    for (const vx of [-hx + 0.55, hx - 0.55]) {
      const vz = side * (hz - 0.005);
      paint.push(box(0.2, 0.09, 0.03, vx, hy - 0.2, vz));
      for (let k = 0; k < 3; k++) dark.push(box(0.16, 0.012, 0.004, vx, hy - 0.225 + k * 0.025, vz + side * 0.015));
    }
  }

  // ---- atap (open top: terpal, dibangun di bawah)
  const roofPts = corrugation(-hx + CAST.x, hx - CAST.x, PITCH * 1.5, 0.022, rounds);
  if (!openTop) paint.push(
    sheet({
      pts: roofPts,
      t0: -hz + RAIL_T,
      t1: hz - RAIL_T,
      tSeg,
      at: (s, t, off) => [s, hy - 0.04 + off, t],
      uv: (s, t) => [(s + hx) / L, (t + hz) / W],
      sAxis: X,
      outward: Y,
      dent: hi ? (s, t) => dentFor(L, 2.2, 0.008)(s, (t + hz) / W) : undefined,
    }),
  );

  // ---- dinding depan (ujung -X)
  const fy0 = -hy + 0.18;
  const fy1 = hy - 0.16;
  paint.push(
    sheet({
      pts: corrugation(-hz + POST, hz - POST, PITCH, DEPTH, rounds),
      t0: fy0,
      t1: fy1,
      tSeg,
      at: (s, t, off) => [-hx + 0.02 + DEPTH - off, t, s],
      uv: (s, t) => [(s + hz) / W, (t + hy) / H],
      sAxis: Z,
      outward: new THREE.Vector3(-1, 0, 0),
    }),
  );
  paint.push(rbox(0.11, 0.18, W - 2 * POST, -hx + 0.06, -hy + 0.09, 0));
  paint.push(rbox(0.11, 0.16, W - 2 * POST, -hx + 0.06, hy - 0.08, 0));

  const metal: THREE.BufferGeometry[] = [];
  addDoorEnd(paint, dark, L, dUv, { ribs: true, handleY: -0.18, sealY: -0.12, hi, metal });
  addFrame(paint, dark, L, true);

  // Kotak dalam gelap: menutup celah; di ujung pintu berhenti di belakang daun.
  dark.push(box(L - 0.18, H - 0.12, W - 0.16, -0.02, 0, 0));

  // ---- terpal open top: lembar di atas busur-busur melintang, rok yang
  // turun menutupi rel atas di keempat sisi, dan deretan mata ayam logam.
  let tarp: THREE.BufferGeometry | null = null;
  if (openTop) {
    const tp: THREE.BufferGeometry[] = [];
    const SK = 0.17; // tinggi rok terpal
    const sy = hy - SK / 2 + 0.01;
    tp.push(box(L - 0.12, 0.012, W - 0.02, 0, hy + 0.012, 0));
    // Busur atap di bawah terpal: punggung melintang tiap ±0,9 m.
    const bows = Math.max(2, Math.round((L - 0.4) / 0.9));
    for (let i = 0; i <= bows; i++) {
      const x = -hx + 0.2 + ((L - 0.4) * i) / bows;
      tp.push(rod(0.02, W - 0.03, x, hy + 0.018, 0, 'z', hi ? 8 : 5));
    }
    for (const side of [1, -1]) {
      tp.push(box(L - 0.1, SK, 0.01, 0, sy, side * (hz + 0.012)));
      tp.push(box(0.01, SK, W - 0.02, side * (hx + 0.012), sy, 0));
    }
    tarp = merge(tp);
    // Mata ayam: tiap ±0,3 m di sisi panjang, tujuh di tiap ujung.
    const n = Math.round((L - 0.3) / 0.3);
    for (const side of [1, -1]) {
      for (let i = 0; i <= n; i++) {
        const x = -hx + 0.15 + ((L - 0.3) * i) / n;
        metal.push(box(0.035, 0.035, 0.006, x, hy - 0.035, side * (hz + 0.019)));
      }
      for (let i = 1; i < 8; i++) metal.push(box(0.006, 0.035, 0.035, side * (hx + 0.019), hy - 0.035, -hz + (W * i) / 8));
    }
  }

  const out: Geo = { paint: merge(paint.map(plainDecal)), dark: merge(dark), metal: merge(metal), tarp, atlas: A };
  geoCache.set(`${L}|${q}|${openTop}`, out);
  return out;
}

// --- material ---------------------------------------------------------------

/**
 * Atlas marka satu livery × panjang. `uniform` adalah objek uniform yang
 * DIPAKAI BERSAMA semua material atlas ini (termasuk salinan di jendela
 * detail): menukar teksturnya cukup dengan mengganti `uniform.value`.
 */
export type Marks = { uniform: { value: THREE.Texture }; zones: CodeZone[]; atlas: Atlas };

/** Tekstur atlas marka dari kanvas. */
/**
 * Skala tekstur atlas terhadap kanvas gambarnya. Atlas digambar di 2048–3072
 * px supaya logo & huruf kecil rapi, tapi diunggah ke GPU pada SETENGAH
 * resolusi: 4–5 juta piksel per atlas × ±100 atlas (livery × ukuran) yang
 * naik ke level dekat sekaligus terukur 525 juta piksel dalam satu zoom —
 * GPU terintegrasi macet 2–6 dtk berkali-kali (±25 dtk total) walau main
 * thread bebas. Setengah resolusi = seperempat piksel; satu sisi kontainer
 * masih 1024–1536 px, di atas ukurannya di layar. Nomor kontainer tidak
 * terpengaruh (digambar shader dari tekstur glyph).
 */
const MARKS_TEX_SCALE = 0.5;

export function makeMarksTexture(source: HTMLCanvasElement): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * MARKS_TEX_SCALE));
  canvas.height = Math.max(1, Math.round(source.height * MARKS_TEX_SCALE));
  const g = canvas.getContext('2d')!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  // Premultiplied: tepi huruf yang difilter bercampur ke cat, bukan ke hitam
  // (tanpa ini bingkai putih logo dikelilingi lingkaran gelap tipis).
  tex.premultiplyAlpha = true;
  tex.anisotropy = 4;
  return tex;
}

/** Atlas marka siap pakai: tekstur + uniform bersama + logo berkas menyusul. */
export function makeMarks(canvas: HTMLCanvasElement, zones: CodeZone[], atlas: Atlas, pending: PendingLogo[]): Marks {
  const marks: Marks = { uniform: { value: makeMarksTexture(canvas) }, zones, atlas };
  loadPendingLogos(canvas, marks, pending);
  return marks;
}

/**
 * Dipanggil saat logo berkas selesai digambar ke atlas. Lapangan memakai
 * frameloop "demand", jadi YardContainers mendaftarkan invalidate() di sini
 * supaya logonya langsung tampak.
 */
export const marksListeners = new Set<() => void>();

/** Gambar logo berkas (public/liveries/) ke atlas setelah termuat. */
/** Luminansi relatif (WCAG) dari komponen sRGB 0–255. */
const relLum = (r: number, gr: number, b: number) => 0.2126 * srgbLin(r) + 0.7152 * srgbLin(gr) + 0.0722 * srgbLin(b);

/**
 * Logo tanpa transparansi (JPG, atau PNG berlatar putih/abu seperti CMA CGM,
 * COSCO, RCL, Wan Hai) akan tampil sebagai kotak di badan kontainer. Latarnya
 * dihapus: piksel yang mirip warna sudut gambar DAN tersambung ke tepi dibuat
 * transparan (flood fill dari tepi). Warna yang sama di dalam logo yang
 * tertutup garis — isi oval RCL — tetap utuh.
 *
 * Mengembalikan true bila ada yang diubah. Gambar yang sudah transparan tidak
 * disentuh.
 */
function knockOutBackground(d: Uint8ClampedArray, w: number, h: number): boolean {
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return false;
  // Warna latar = rata-rata empat sudut.
  let br = 0, bg = 0, bb = 0;
  for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
    const i = (y * w + x) * 4;
    br += d[i] / 4;
    bg += d[i + 1] / 4;
    bb += d[i + 2] / 4;
  }
  const near = (i: number) => Math.abs(d[i] - br) + Math.abs(d[i + 1] - bg) + Math.abs(d[i + 2] - bb) < 70;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (x: number, y: number) => {
    const p = y * w + x;
    if (seen[p]) return;
    seen[p] = 1;
    if (near(p * 4)) stack.push(p);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  let changed = false;
  while (stack.length) {
    const p = stack.pop()!;
    d[p * 4 + 3] = 0;
    changed = true;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  // Daerah latar yang TERTUTUP tapi kecil = lubang huruf (a, o, d, g pada
  // "Hapag-Lloyd") — ikut dihapus supaya cat badan terlihat di dalamnya.
  // Daerah tertutup yang besar (isi oval RCL) tetap utuh: itu bagian logo.
  const maxHole = w * h * 0.004;
  const comp: number[] = [];
  for (let p0 = 0; p0 < w * h; p0++) {
    if (seen[p0] || !near(p0 * 4)) continue;
    comp.length = 0;
    seen[p0] = 1;
    const st = [p0];
    while (st.length) {
      const p = st.pop()!;
      comp.push(p);
      const x = p % w;
      const y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && !seen[q] && near(q * 4)) {
          seen[q] = 1;
          st.push(q);
        }
      }
    }
    if (comp.length <= maxHole) {
      for (const p of comp) d[p * 4 + 3] = 0;
      changed = true;
    }
  }
  return changed;
}

/**
 * Pangkas pinggiran transparan logo dan ukur warna rata-ratanya.
 * Banyak berkas logo punya ruang kosong lebar (Maersk.png 960×960 dengan logo
 * hanya di pita tengah) — tanpa dipangkas, logonya tergambar kecil.
 */
/** Sisi terpanjang logo saat dianalisis. Logo digambar ≤ ±300 px di atlas;
 *  menganalisis PNG 960–2000 px utuh (flood-fill latar per piksel) memakan
 *  detik-detik CPU saat halaman dibuka. */
const LOGO_MAX = 512;

function analyzeLogo(img: HTMLImageElement) {
  const c = document.createElement('canvas');
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const k = Math.min(1, LOGO_MAX / Math.max(iw, ih));
  c.width = Math.max(1, Math.round(iw * k));
  c.height = Math.max(1, Math.round(ih * k));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, c.width, c.height);
  const imgData = g.getImageData(0, 0, c.width, c.height);
  const d = imgData.data;
  if (knockOutBackground(d, c.width, c.height)) g.putImageData(imgData, 0, 0);
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  let sr = 0, sg = 0, sb = 0, n = 0;
  // Sampel luminansi piksel logo (tiap ke-7), untuk menilai kontras per piksel.
  const lums: number[] = [];
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (d[i + 3] < 24) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sr += d[i];
      sg += d[i + 1];
      sb += d[i + 2];
      if (n % 7 === 0) lums.push(relLum(d[i], d[i + 1], d[i + 2]));
      n++;
    }
  }
  if (x1 < 0) return { canvas: c, sx: 0, sy: 0, sw: c.width, sh: c.height, lum: 0, lums };
  return { canvas: c, sx: x0, sy: y0, sw: x1 - x0 + 1, sh: y1 - y0 + 1, lum: relLum(sr / n, sg / n, sb / n), lums };
}

type LogoAnalysis = ReturnType<typeof analyzeLogo>;
/**
 * Satu unduhan + satu analisis per BERKAS logo. Berkas yang sama dipakai
 * banyak atlas (20ft/40ft × GP/reefer/tank × sisi), dan dulu dianalisis ulang
 * untuk masing-masing — puluhan long task saat halaman dibuka.
 */
const logoCache = new Map<string, Promise<LogoAnalysis | null>>();
function loadLogo(file: string): Promise<LogoAnalysis | null> {
  let hit = logoCache.get(file);
  if (!hit) {
    hit = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(analyzeLogo(img));
      img.onerror = () => {
        console.warn('[livery] logo tidak ditemukan:', file);
        resolve(null);
      };
      img.src = `/liveries/${encodeURIComponent(file)}`;
    });
    logoCache.set(file, hit);
  }
  return hit;
}

/**
 * Tekstur atlas dibuat ulang PALING BANYAK sekali per frame, berapa pun logo
 * yang selesai di frame itu. Dulu tiap logo membuat dan mengunggah atlas
 * baru — puluhan unggahan tekstur besar berturut-turut saat halaman dibuka.
 */
const dirtyMarks = new Map<Marks, HTMLCanvasElement>();
let refreshQueued = false;
function queueMarksRefresh(marks: Marks, canvas: HTMLCanvasElement) {
  dirtyMarks.set(marks, canvas);
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    for (const [m, c] of dirtyMarks) {
      // Tekstur BARU, bukan needsUpdate pada yang lama: di GPU tertentu
      // (terukur di ANGLE/D3D11) unggah ulang atlas 20ft yang sudah terpasang
      // tidak terbawa, sehingga logo tidak pernah tampak. Tekstur baru selalu
      // diunggah utuh, dan semua material atlas ini memakai uniform yang sama.
      const old = m.uniform.value;
      m.uniform.value = makeMarksTexture(c);
      old.dispose();
    }
    dirtyMarks.clear();
    marksListeners.forEach((fn) => fn());
  });
}

export function loadPendingLogos(canvas: HTMLCanvasElement, marks: Marks, pending: PendingLogo[]) {
  const g = canvas.getContext('2d')!;
  for (const p of pending) {
    void loadLogo(p.file).then((a) => {
      if (!a) return;
      const c = p.crop ?? [0, 0, 1, 1];
      const src = { sx: a.sx + a.sw * c[0], sy: a.sy + a.sh * c[1], sw: a.sw * c[2], sh: a.sh * c[3] };
      const k = Math.min(p.w / src.sw, p.h / src.sh);
      const w = src.sw * k;
      const h = src.sh * k;
      // Papan latar kalau logo nyaris sewarna dengan cat (logo ONE magenta di
      // badan magenta, MERATUS biru tua di badan biru). Dinilai per piksel:
      // papan dipasang bila kurang dari separuh piksel logo berkontras >= 2
      // terhadap cat. Rata-rata warna saja menyesatkan — logo merah + biru
      // (PIL, RCL) rata-ratanya mirip abu-abu padahal tiap warnanya terbaca.
      const hex = p.body.replace('#', '');
      const bodyLum = relLum(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16));
      const ratio = (l: number) => (Math.max(l, bodyLum) + 0.05) / (Math.min(l, bodyLum) + 0.05);
      // Piksel sangat terang (isian putih di dalam logo, mis. oval RCL) tidak
      // dinilai: ia isian, bukan bagian yang harus terbaca.
      const ink = a.lums.filter((l) => l < 0.8);
      const pool = ink.length ? ink : a.lums;
      const readable = pool.length ? pool.filter((l) => ratio(l) >= 2).length / pool.length : 1;
      if (readable < 0.5) {
        // Tanpa papan latar: logo digambar satu warna (warna tulisan livery)
        // langsung di atas cat. Isian sangat terang di dalam logo (oval RCL,
        // latar kotak di berkas) dibuang dulu — kalau ikut diwarnai, logonya
        // jadi gumpalan polos tanpa bentuk.
        const tw = Math.max(1, Math.round(w));
        const th = Math.max(1, Math.round(h));
        const tc = document.createElement('canvas');
        tc.width = tw;
        tc.height = th;
        const tg = tc.getContext('2d', { willReadFrequently: true })!;
        tg.drawImage(a.canvas, src.sx, src.sy, src.sw, src.sh, 0, 0, tw, th);
        const img = tg.getImageData(0, 0, tw, th);
        const d = img.data;
        const ink = (p.ink ?? '#ffffff').replace('#', '');
        const ir = parseInt(ink.slice(0, 2), 16);
        const ig = parseInt(ink.slice(2, 4), 16);
        const ib = parseInt(ink.slice(4, 6), 16);
        // Kalau tintanya sendiri terang, buang isian terang; kalau gelap, buang isian gelap.
        const inkLight = relLum(ir, ig, ib) > 0.5;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue;
          const l = relLum(d[i], d[i + 1], d[i + 2]);
          // Isian = piksel yang nyaris sewarna tinta (dekat putih untuk tinta
          // putih): itu latar/isian logo, bukan garisnya.
          const fill = inkLight ? l > 0.8 : l < 0.04;
          if (fill) {
            d[i + 3] = 0;
            continue;
          }
          d[i] = ir;
          d[i + 1] = ig;
          d[i + 2] = ib;
        }
        tg.putImageData(img, 0, 0);
        g.drawImage(tc, p.cx - w / 2, p.cy - h / 2, w, h);
      } else {
        g.drawImage(a.canvas, src.sx, src.sy, src.sw, src.sh, p.cx - w / 2, p.cy - h / 2, w, h);
      }
      queueMarksRefresh(marks, canvas);
    });
  }
}

const marksTexCache = new Map<string, Marks>();

function marksTexture(L: number, A: Atlas, liv: Livery): Marks {
  const key = `${L}|${liveryKey(liv)}`;
  const hit = marksTexCache.get(key);
  if (hit) return hit;
  const { canvas, zones, pending } = drawMarkings(L, A, liv);
  const out = makeMarks(canvas, zones, A, pending);
  marksTexCache.set(key, out);
  return out;
}

/**
 * Menyuntikkan atlas marka ke shader cat: warna cat (sudah × instanceColor)
 * ditimpa marka sesuai alpha-nya, dengan filter tekstur biasa — tepi huruf
 * halus, tanpa alphaTest, tanpa lapisan kedua yang bisa z-fighting.
 *
 * Marka hanya sedikit ikut instanceColor: tetap terbaca di atas cat line apa
 * pun, tapi ikut kuning saat disorot dan redup saat tersaring.
 */
export function withMarkings(mat: THREE.Material, marks: Marks, inkColor: string = INK) {
  const z = zoneUniforms(marks.zones, marks.atlas.w, marks.atlas.h, marks.atlas.side);
  // Zona nomor DIBAKAR sebagai konstanta GLSL, bukan array uniform. Array
  // uniform yang diindeks dinamis (zoneMap[int(...)]) membuat driver GPU
  // terintegrasi menyalin seluruh array ke register tiap fragment, walau
  // cabangnya dilewati — terukur ±20 ms/frame untuk 700 kontainer. Zona
  // tetap per material (livery × panjang), jadi konstanta sudah cukup;
  // harganya satu program shader per atlas, bukan satu untuk semua.
  const f = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : v.toFixed(6));
  const nZ = z.count;
  const nM = Math.max(1, marks.zones.reduce((n, zz) => n + zz.map.length, 0));
  const glslZones =
    nZ === 0
      ? ''
      : `const vec4 ZR[${nZ}] = vec4[${nZ}](${z.rect.slice(0, nZ).map((r) => `vec4(${f(r.x)},${f(r.y)},${f(r.z)},${f(r.w)})`).join(',')});
        const vec2 ZI[${nZ}] = vec2[${nZ}](${z.info.slice(0, nZ).map((r) => `vec2(${f(r.x)},${f(r.y)})`).join(',')});
        const float ZM[${nM}] = float[${nM}](${z.map.slice(0, nM).map(f).join(',')});
        const vec4 ZB0 = vec4(${[z.bounds[0].x, z.bounds[0].y, z.bounds[0].z, z.bounds[0].w].map(f).join(',')});
        const vec4 ZB1 = vec4(${[z.bounds[1].x, z.bounds[1].y, z.bounds[1].z, z.bounds[1].w].map(f).join(',')});`;
  const zoneKey = glslZones.replace(/\s+/g, '');
  // Warna nomor kontainer = warna tulisan livery (putih di Meratus biru).
  const ink = new THREE.Color(inkColor);
  // Penanda untuk YardContainers / InspectView: geometri mesh ini perlu
  // atribut nomor kontainer (containerCode.withCodes).
  mat.userData.containerCode = true;
  // Untuk pemanasan GPU: YardContainers mengunggah tekstur atlas ini di waktu
  // tenang sebelum level dekat boleh tampil (uniform bersama, nilainya bisa diganti).
  mat.userData.marksUniform = marks.uniform;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.decalMap = marks.uniform;
    shader.uniforms.glyphMap = { value: glyphTexture(NARROW) };
    shader.uniforms.codeInk = { value: ink };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 decalUv;
        varying vec2 vDecalUv;
        attribute vec4 aCode0;
        attribute vec4 aCode1;
        flat varying vec4 vCode0;
        flat varying vec4 vCode1;`,
      )
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvDecalUv = decalUv;\nvCode0 = aCode0;\nvCode1 = aCode1;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D decalMap;
        uniform sampler2D glyphMap;
        ${glslZones}
        uniform vec3 codeInk;
        bool inRect(vec2 p, vec4 r) { return p.x >= r.x && p.x <= r.z && p.y >= r.y && p.y <= r.w; }
        varying vec2 vDecalUv;
        flat varying vec4 vCode0;
        flat varying vec4 vCode1;
        int codeChar(int k) {
          float v = k < 12 ? vCode0[k / 3] : vCode1.x;
          int iv = int(v + 0.5);
          int p = k - (k / 3) * 3;
          int d = p == 0 ? 1 : (p == 1 ? 37 : 1369);
          int c = iv / d;
          return c - (c / 37) * 37;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 tintK = vec3(1.0);
          #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
            float lit = max(vColor.r, max(vColor.g, vColor.b));
            tintK = mix(vec3(1.0), vColor.rgb / max(lit, 1e-3), 0.25) * clamp(lit * 1.6, 0.2, 1.0);
          #endif
          vec4 dc = texture2D(decalMap, vDecalUv);
          diffuseColor.rgb = diffuseColor.rgb * (1.0 - dc.a) + dc.rgb * tintK;
          // Nomor kontainer asli, per instance. Loop zonanya mahal di GPU
          // terintegrasi (indeks uniform dinamis per piksel, dikalikan
          // overshading segitiga mikro — terukur 30 ms/frame untuk 700
          // kontainer), jadi hanya dijalankan di dalam dua kotak pembatas
          // tempat nomor berada; piksel badan lainnya lewat dengan 2 uji.
          #if ${nZ > 0 ? 1 : 0}
          if (vCode1.w > 1.5 && (inRect(vDecalUv, ZB0) || inRect(vDecalUv, ZB1))) {
            for (int i = 0; i < ${nZ}; i++) {
              vec4 r = ZR[i];
              if (vDecalUv.x >= r.x && vDecalUv.x <= r.z && vDecalUv.y >= r.y && vDecalUv.y <= r.w) {
                float fx = (vDecalUv.x - r.x) / (r.z - r.x) * ZI[i].x;
                int slot = min(int(fx), int(ZI[i].x) - 1);
                float src = ZM[int(ZI[i].y) + slot];
                if (src >= 0.0) {
                  int ch = codeChar(int(src));
                  if (ch < 36) {
                    vec2 guv = vec2((float(ch) + fract(fx)) / 37.0, (vDecalUv.y - r.y) / (r.w - r.y));
                    float a = texture2D(glyphMap, guv).a;
                    diffuseColor.rgb = mix(diffuseColor.rgb, codeInk * tintK, a);
                  }
                }
              }
            }
          }
          #endif
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'real-ctr-paint-v4|' + zoneKey;
}

type Variant = 'tint' | 'plain';
const modelCache = new Map<string, InstancedModel>();

/**
 * Logo merek di daun pintu KIRI bagian atas (dilihat dari belakang), warna =
 * warna tulisan livery. Textainer: "tex" huruf kecil serif, mendatar.
 */
const DOOR_LOGO: Record<string, { text: string; font: string; weight: number; px: number }> = {
  TEX_GP: { text: 'tex', font: "Georgia, 'Times New Roman', serif", weight: 500, px: 0.46 },
};

/** Logo bergambar di daun pintu kiri atas (KMTC: kotak bendera K, foto asli). */
const DOOR_FLAG: Record<string, 'kmtc' | 'hsd' | 'cai' | 'apl' | 'bluesky' | 'ues'> = { KMTC_GP: 'kmtc', HAMBURGSUD_GP: 'hsd', CAI_GP: 'cai', APL_GP: 'apl', BLUESKY_GP: 'bluesky', UES_GP: 'ues' };

/** Terpal PVC biru open top: satu material bersama, kusam, tidak ikut pewarnaan. */
let tarpMat: THREE.MeshPhongMaterial | null = null;
function tarpMaterial() {
  tarpMat ??= new THREE.MeshPhongMaterial({ color: new THREE.Color('#1d3f94'), shininess: 6, specular: new THREE.Color('#1a2238') });
  return tarpMat;
}

/** Open top menurut data: kode ISO berkelompok U (22U1, 42U1, 45U1…) atau jenis OT. */
export const isOpenTop = (c: { isoCode?: string; typeCode?: string }) =>
  (c.isoCode ?? '').toUpperCase().charAt(2) === 'U' || (c.typeCode ?? '').toUpperCase() === 'OT';

/**
 * Model instanced kontainer realistis, berbentuk sama dengan hasil olahan aset
 * GLB (parts20 + parts40), jadi YardContainers bisa menukarnya langsung.
 */
export function realisticContainerModel(
  variant: Variant,
  liv: Livery = MAERSK,
  quality: Quality = 'yard',
  /** Open top (ISO 22U1 dsb.): atap terpal biru, bukan atap baja. */
  openTop = false,
): InstancedModel {
  const cacheKey = `${variant}|${quality}|${liveryKey(liv)}|${openTop}`;
  const hit = modelCache.get(cacheKey);
  if (hit) return hit;
  const { tex, normal, mean } = paintMaps();
  const level = TARGET_LINEAR / mean;
  const paintColor = new THREE.Color();
  // Cat badan dari livery saat pewarnaan mati; abu netral saat diwarnai.
  if (variant === 'plain') paintColor.set(liv.bodyColor).multiplyScalar(level);
  else paintColor.setRGB(level, level, level, THREE.LinearSRGBColorSpace);

  const dark = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#25282b'),
    shininess: 10,
    specular: new THREE.Color('#15181b'),
  });

  const partsFor = (L: number): ModelPart[] => {
    const geo = buildGeometry(L, quality, openTop);
    // Cat industri semi-gloss: sorotan lebar dan lembut. Satu material per
    // panjang karena atlas markanya berbeda.
    const paint = new THREE.MeshPhongMaterial({
      color: paintColor,
      map: tex,
      // Normal map (1 sampel), bukan bump map (3 sampel + turunan): kulit
      // jeruk yang sama, sepertiga biaya teksturnya.
      // Kulit jeruk hanya terlihat dari dekat; di lapangan sampel teksturnya
      // terbuang (lihat Quality).
      normalMap: quality === 'inspect' ? normal : null,
      normalScale: new THREE.Vector2(0.6, 0.6),
      shininess: 26,
      specular: new THREE.Color('#3a4048'),
    });
    // Nomor kontainer dry/GP seragam putih (hitam di badan putih), apa pun
    // warna tulisan livery-nya; logo & tulisan merek tetap warna livery.
    withMarkings(paint, marksTexture(L, geo.atlas, liv), gpCodeInk(liv.bodyColor));
    return [
      { name: `gp-${liv.code}-${L}-paint`, geometry: geo.paint, material: paint },
      { name: `gp-${liv.code}-${L}-dark`, geometry: geo.dark, material: dark },
      { name: `gp-${liv.code}-${L}-metal`, geometry: geo.metal, material: doorMetalMaterial() },
      ...(geo.tarp ? [{ name: `gp-${liv.code}-${L}-tarp`, geometry: geo.tarp, material: tarpMaterial() }] : []),
    ];
  };

  const model: InstancedModel = { parts20: partsFor(BOX.len20), parts40: partsFor(BOX.len40) };
  modelCache.set(cacheKey, model);
  return model;
}

/** Jumlah segitiga per kontainer (untuk README / uji). */
export function realisticTriangles(L: number = BOX.len20, quality: Quality = 'yard'): number {
  const g = buildGeometry(L, quality);
  return triangleCount(g.paint) + triangleCount(g.dark) + triangleCount(g.metal);
}
