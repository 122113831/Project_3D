import * as THREE from 'three';
import { BOX } from './constants';
import { TARGET_LINEAR, type InstancedModel, type ModelPart } from './containerModel';
import { liveryKey, type Livery } from './livery';
import { addZone, MAP, type CodeZone } from './containerCode';
import {
  box,
  drawCode,
  drawWeightTable,
  makeMarks,
  merge,
  NARROW,
  NO_DECAL,
  paintMaps,
  plainDecal,
  rbox,
  rod,
  roundRect,
  triangleCount,
  withMarkings,
  type Atlas,
  type Marks,
  type PendingLogo,
  type Quality,
  type Vec2,
} from './realisticContainer';

/**
 * ISO tank realistis — duplikat BARU di samping aset tank GLB lama (aset lama
 * tidak diubah dan tetap dipakai tank yang tidak punya livery TANK di
 * master). Mengikuti foto tank Seaco: rangka balok navy dengan diagonal di
 * kedua ujung, tabung putih berkepala cembung, walkway & manlid di atas,
 * tangga di ujung, kotak dokumen, katup bawah, dan pipa uap di samping.
 *
 * Marka dicampur ke cat tabung lewat shader yang sama dengan GP/reefer
 * (withMarkings), termasuk NOMOR ASLI tiap tank di samping dan di ujung.
 *
 * Panjang selalu 20ft (tank di lapangan ini hanya 20ft), memanjang pada
 * sumbu X seperti model GP.
 */

const L = BOX.len20;
const H = BOX.height;
const W = BOX.width;
const hx = L / 2;
const hy = H / 2;
const hz = W / 2;

/** Jari-jari tabung, pusatnya, ujung bagian silinder, dan dalam kepala cembung. */
const R = 1.1;
const YC = 0.05;
const XC = hx - 0.62;
const HEAD = 0.4;
/** Pita marka di samping tabung: ±55° dari sumbu Z. */
const BAND = (55 * Math.PI) / 180;
const BAND_Y0 = YC - R * Math.sin(BAND);
const BAND_Y1 = YC + R * Math.sin(BAND);
const BAND_H = BAND_Y1 - BAND_Y0;

/** Warna rangka (navy Seaco) dan logam (tangga, kotak, pipa). */
const FRAME_COLOR = '#1F2C4E';
const METAL_COLOR = '#B9BDC1';

/**
 * Atlas: atas = pita samping (panjang × tinggi pita), bawah-kiri = kepala
 * tabung ujung +X (persegi 2R × 2R, proyeksi datar).
 */
function atlasFor(): Atlas {
  const w = 2048;
  const side = Math.round((w * BAND_H) / L);
  const doorH = 1024;
  return { w, h: side + doorH, side, doorW: doorH, doorH };
}

type V3 = [number, number, number];

/** Pita silinder di antara sudut φ0..φ1 (φ=0 menghadap +Z), dengan decal opsional. */
function shellStrip(
  phi0: number,
  phi1: number,
  seg: number,
  decal: ((x: number, y: number) => Vec2) | null,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const duv: number[] = [];
  const at = (x: number, phi: number) => {
    const ny = Math.sin(phi);
    const nz = Math.cos(phi);
    const y = YC + R * ny;
    pos.push(x, y, R * nz);
    nor.push(0, ny, nz);
    uv.push((x + hx) / L, phi / (Math.PI * 2));
    duv.push(...(decal ? decal(x, y) : NO_DECAL));
  };
  for (let i = 0; i < seg; i++) {
    const a = phi0 + ((phi1 - phi0) * i) / seg;
    const b = phi0 + ((phi1 - phi0) * (i + 1)) / seg;
    // Hadap keluar: urutan (x0,a) (x0,b) (x1,b) untuk φ naik berlawanan jarum
    // jam dilihat dari +X.
    at(-XC, a);
    at(XC, a);
    at(XC, b);
    at(-XC, a);
    at(XC, b);
    at(-XC, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('decalUv', new THREE.Float32BufferAttribute(duv, 2));
  return g;
}

/**
 * Kepala tabung cembung (setengah elipsoid) di ujung `dir` (+1 = +X).
 * Normal dari gradien elipsoid, jadi sorotannya membulat mulus.
 */
function head(dir: 1 | -1, seg: number, rings: number, decal: ((y: number, z: number) => Vec2) | null) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const duv: number[] = [];
  const vert = (alpha: number, phi: number) => {
    const r = R * Math.cos(alpha);
    const x = dir * (XC + HEAD * Math.sin(alpha));
    const y = YC + r * Math.sin(phi);
    const z = r * Math.cos(phi);
    // Gradien (x'/a², y'/R², z'/R²) dengan x' = jarak dari pangkal kepala.
    const n = new THREE.Vector3((dir * HEAD * Math.sin(alpha)) / (HEAD * HEAD), (y - YC) / (R * R), z / (R * R)).normalize();
    pos.push(x, y, z);
    nor.push(n.x, n.y, n.z);
    uv.push((y + R) / (2 * R), (z + R) / (2 * R));
    duv.push(...(decal ? decal(y, z) : NO_DECAL));
  };
  for (let i = 0; i < rings; i++) {
    const a0 = (Math.PI / 2) * (i / rings);
    const a1 = (Math.PI / 2) * ((i + 1) / rings);
    for (let j = 0; j < seg; j++) {
      const p0 = (Math.PI * 2 * j) / seg;
      const p1 = (Math.PI * 2 * (j + 1)) / seg;
      const quad: [number, number][] =
        dir > 0
          ? [[a0, p0], [a1, p0], [a1, p1], [a0, p0], [a1, p1], [a0, p1]]
          : [[a0, p0], [a1, p1], [a1, p0], [a0, p0], [a0, p1], [a1, p1]];
      for (const [a, p] of quad) vert(a, p);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('decalUv', new THREE.Float32BufferAttribute(duv, 2));
  return g;
}

/** Balok persegi dari titik a ke b (diagonal rangka). */
function beam(a: V3, b: V3, t: number): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const g = new THREE.BoxGeometry(len, t, t).toNonIndexed();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), vb.clone().sub(va).normalize());
  g.applyQuaternion(q);
  const mid = va.add(vb).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

/** Cincin (pita insulasi / sadel) mengelilingi tabung di x. */
function ring(x: number, r: number, tube: number, seg: number) {
  const g = new THREE.TorusGeometry(r, tube, 4, seg).toNonIndexed();
  g.rotateY(Math.PI / 2);
  g.translate(x, YC, 0);
  return g;
}

type Geo = {
  paint: THREE.BufferGeometry;
  frame: THREE.BufferGeometry;
  metal: THREE.BufferGeometry;
  dark: THREE.BufferGeometry;
  atlas: Atlas;
};
const geoCache = new Map<string, Geo>();

/**
 * Bentuk atap tank. 'basic' = walkway kisi gelap + satu manlid (bawaan).
 * 'cimc' = atap tank CIMC (Eagletainer, foto asli): dua jalur pijakan
 * aluminium di kiri-kanan, lajur tengah berisi grating di kedua ujung, dua
 * kotak manhole cekung bertutup bundar berbaut, dan palang rangka melintang.
 */
type TankTop = 'basic' | 'cimc';
const TANK_TOP: Record<string, TankTop> = { EAGLE_TANK: 'cimc', EWAY_TANK: 'cimc', EXSIF_TANK: 'cimc' };

function buildGeometry(q: Quality, topStyle: TankTop = 'basic'): Geo {
  const hit = geoCache.get(`${q}|${topStyle}`);
  if (hit) return hit;
  const hi = q === 'inspect';
  const A = atlasFor();
  const seg = hi ? 16 : 8; // segmen per pita (4 pita = 64 / 32 keliling)
  const paint: THREE.BufferGeometry[] = [];
  const frame: THREE.BufferGeometry[] = [];
  const metal: THREE.BufferGeometry[] = [];
  const dark: THREE.BufferGeometry[] = [];

  // ---- tabung: 4 pita dengan vertex sendiri-sendiri, supaya decalUv pita
  // samping tidak terinterpolasi ke titik "tanpa marka" (garis di atlas).
  const sideT = (y: number) => (y - BAND_Y0) / BAND_H;
  const sideUv = (u01: number, t01: number): Vec2 => [u01, 1 - ((1 - t01) * A.side) / A.h];
  paint.push(shellStrip(-BAND, BAND, seg, (x, y) => sideUv((x + hx) / L, sideT(y))));
  paint.push(shellStrip(Math.PI - BAND, Math.PI + BAND, seg, (x, y) => sideUv((hx - x) / L, sideT(y))));
  paint.push(shellStrip(BAND, Math.PI - BAND, seg, null));
  paint.push(shellStrip(Math.PI + BAND, Math.PI * 2 - BAND, seg, null));
  // Kepala: +X bermarka (proyeksi datar; dilihat dari +X, kanan = -Z).
  const endUv = (y: number, z: number): Vec2 => {
    const u01 = (R - z) / (2 * R);
    const t01 = (y - (YC - R)) / (2 * R);
    return [(u01 * A.doorW) / A.w, 1 - (A.side + (1 - t01) * A.doorH) / A.h];
  };
  paint.push(head(1, seg * 4, hi ? 8 : 5, endUv));
  // Kepala -X memakai marka yang SAMA (nomor, tabel berat, logo merek),
  // dicerminkan: dilihat dari -X, kanan = +Z. Tank asli bermarka di kedua
  // ujung — dulu ujung ini polos, logo Raffles di tengah kepala hanya ada di
  // satu sisi.
  paint.push(head(-1, seg * 4, hi ? 8 : 5, (y, z) => endUv(y, -z)));
  // Pita insulasi tipis (baja tahan karat di atas cladding).
  for (const x of [-XC + 0.05, -XC / 3, XC / 3, XC - 0.05]) metal.push(ring(x, R + 0.004, 0.012, seg * 4));

  // ---- rangka navy
  const POST = 0.16;
  for (const ex of [1, -1]) {
    const xe = ex * (hx - POST / 2);
    // Tiang sudut, palang atas & bawah ujung.
    for (const ez of [1, -1]) frame.push(rbox(POST, H - 0.2, POST, xe, 0, ez * (hz - POST / 2), 0.015));
    frame.push(rbox(POST, 0.14, W - 0.3, xe, hy - 0.07, 0, 0.012));
    frame.push(rbox(POST, 0.16, W - 0.3, xe, -hy + 0.08, 0, 0.012));
    // Sadel: cincin rangka di pangkal kepala, diagonal dari keempat sudut.
    const xs = ex * (XC + 0.02);
    frame.push(ring(xs, R + 0.03, 0.05, seg * 4));
    for (const ez of [1, -1]) {
      for (const ey of [1, -1]) {
        const corner: V3 = [ex * (hx - POST / 2), ey * (hy - 0.12), ez * (hz - 0.12)];
        const onRing: V3 = [xs, YC + ey * (R + 0.03) * Math.SQRT1_2, ez * (R + 0.03) * Math.SQRT1_2];
        frame.push(beam(corner, onRing, 0.11));
      }
    }
  }
  // Rel samping atas & bawah sepanjang tank.
  for (const ez of [1, -1]) {
    frame.push(rbox(L - 0.3, 0.16, 0.12, 0, -hy + 0.08, ez * (hz - 0.06), 0.014));
    frame.push(rbox(L - 0.3, 0.12, 0.1, 0, hy - 0.06, ez * (hz - 0.05), 0.014));
  }
  // Corner casting.
  for (const ex of [1, -1])
    for (const ey of [1, -1])
      for (const ez of [1, -1]) {
        dark.push(rbox(0.178, 0.118, 0.162, ex * (hx - 0.089), ey * (hy - 0.059), ez * (hz - 0.081), 0.012));
      }

  // ---- atas
  const top = YC + R;
  if (topStyle === 'basic') {
    // Walkway kisi gelap di atas penyangga, manlid & katup.
    dark.push(box(L - 1.6, 0.025, 0.56, 0, top + 0.1, 0));
    for (const x of [-1.8, -0.6, 0.6, 1.8]) metal.push(box(0.05, 0.1, 0.5, x, top + 0.04, 0));
    metal.push(rod(0.3, 0.14, 0, top + 0.06, 0, 'y', hi ? 20 : 12));
    metal.push(rod(0.26, 0.03, 0, top + 0.15, 0, 'y', hi ? 20 : 12));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      dark.push(rod(0.02, 0.07, Math.cos(a) * 0.28, top + 0.16, Math.sin(a) * 0.28, 'y', 6));
    }
    metal.push(rod(0.07, 0.22, 0.9, top + 0.1, 0.12, 'y', 10));
    dark.push(rod(0.09, 0.03, 0.9, top + 0.22, 0.12, 'y', 10));
  } else {
    // Tinggi pijakan: rata dengan puncak rangka.
    const deck = hy - 0.035;
    const x0 = -hx + 0.22;
    const x1 = hx - 0.22;
    // Jalur pijakan kiri & kanan: tiga panel aluminium per sisi, dengan
    // garis-garis tonjolan anti-selip (pelat "tread") dan celah antarpanel.
    const zIn = 0.4;
    const zOut = hz - 0.16;
    const wz = zOut - zIn;
    const panels = 3;
    const pl = (x1 - x0) / panels;
    for (const ez of [1, -1]) {
      const zc = ez * (zIn + wz / 2);
      for (let i = 0; i < panels; i++) {
        const cx = x0 + pl * (i + 0.5);
        metal.push(box(pl - 0.03, 0.025, wz, cx, deck, zc));
        if (hi) {
          for (let k = 1; k < 14; k++) {
            dark.push(box(0.012, 0.004, wz - 0.06, cx - pl / 2 + (k * pl) / 14, deck + 0.014, zc));
          }
        }
      }
      // Penyangga jalur di atas tabung, dan palang dari rel samping.
      for (const x of [-1.9, -0.65, 0.65, 1.9]) {
        metal.push(box(0.05, deck - top + 0.02, 0.05, x, (deck + top) / 2 - 0.02, ez * (zIn + 0.05)));
        frame.push(rbox(0.07, 0.06, wz + 0.2, x, hy - 0.07, ez * (zIn + wz / 2 + 0.08), 0.01));
      }
    }
    // Lajur tengah (|z| < zIn): grating ujung, kotak manhole, grating tengah.
    const grating = (xa: number, xb: number) => {
      const len = xb - xa;
      dark.push(box(len, 0.02, 2 * zIn - 0.04, (xa + xb) / 2, deck - 0.005, 0));
      const n = Math.round(len / (hi ? 0.045 : 0.09));
      for (let i = 0; i <= n; i++) metal.push(box(0.012, 0.03, 2 * zIn - 0.04, xa + (len * i) / n, deck, 0));
      for (const ez of [1, -1]) metal.push(box(len, 0.035, 0.02, (xa + xb) / 2, deck, ez * (zIn - 0.02)));
    };
    const manhole = (xa: number, xb: number) => {
      const cx = (xa + xb) / 2;
      const len = xb - xa;
      const wall = 0.16;
      const yb = deck - wall / 2;
      // Dinding kotak cekung dan dasar di atas tabung.
      for (const ez of [1, -1]) metal.push(box(len, wall, 0.02, cx, yb, ez * (zIn - 0.03)));
      for (const ex of [1, -1]) metal.push(box(0.02, wall, 2 * zIn - 0.06, cx + (ex * len) / 2, yb, 0));
      metal.push(box(len, 0.015, 2 * zIn - 0.06, cx, deck - wall + 0.01, 0));
      // Tutup bundar berbaut kupu-kupu dan katup napas di pojok.
      const ly = deck - wall + 0.05;
      metal.push(rod(0.27, 0.05, cx, ly, 0, 'y', hi ? 24 : 12));
      metal.push(rod(0.22, 0.012, cx, ly + 0.03, 0, 'y', hi ? 24 : 12));
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        dark.push(box(0.07, 0.02, 0.025, cx + Math.cos(a) * 0.29, ly + 0.03, Math.sin(a) * 0.29));
      }
      metal.push(rod(0.055, 0.12, cx + len / 2 - 0.12, ly + 0.05, zIn - 0.13, 'y', 10));
      dark.push(rod(0.065, 0.025, cx + len / 2 - 0.12, ly + 0.12, zIn - 0.13, 'y', 10));
    };
    grating(1.95, x1);
    manhole(1.15, 1.9);
    grating(0.25, 0.85);
    manhole(-0.6, 0.2);
    grating(x0, -1.95);
    // Palang rangka biru melintang di atas lajur tengah.
    for (const x of [1.0, -0.78]) frame.push(rbox(0.09, 0.07, W - 0.22, x, hy - 0.06, 0, 0.012));
  }

  // ---- ujung +X: tangga di sisi -Z, kotak dokumen di sisi +Z, katup bawah.
  const lx = hx - 0.1;
  for (const z of [-0.55, -0.85]) metal.push(rod(0.018, H - 0.3, lx, 0, z, 'y', 6));
  for (let i = 0; i < 9; i++) metal.push(rod(0.012, 0.3, lx, -hy + 0.35 + i * 0.25, -0.7, 'z', 5));
  metal.push(box(0.14, 0.55, 0.3, hx - 0.12, -0.15, 0.82));
  dark.push(box(0.01, 0.5, 0.26, hx - 0.05, -0.15, 0.82));
  dark.push(box(0.28, 0.2, 0.3, hx - 0.3, YC - R + 0.08, 0));
  metal.push(rod(0.05, 0.22, hx - 0.2, YC - R + 0.04, 0, 'x', 10));
  dark.push(rod(0.07, 0.03, hx - 0.07, YC - R + 0.04, 0, 'x', 10));

  // ---- pipa uap di sisi +Z, bawah (foto ke-2), dengan katup.
  const py = YC - R * 0.8;
  const pz = Math.sqrt(R * R - (py - YC) ** 2) + 0.06;
  metal.push(rod(0.03, L - 1.6, 0, py, pz, 'x', 8));
  metal.push(rod(0.025, L - 2.0, 0, py - 0.22, pz - 0.05, 'x', 8));
  for (const x of [-1.7, -0.6, 0.5, 1.6]) {
    metal.push(rod(0.02, 0.22, x, py - 0.11, pz - 0.02, 'y', 6));
    dark.push(box(0.08, 0.06, 0.08, x, py, pz + 0.02));
  }

  const out: Geo = {
    paint: merge(paint),
    frame: merge(frame.map(plainDecal)),
    metal: merge(metal.map(plainDecal)),
    dark: merge(dark.map(plainDecal)),
    atlas: A,
  };
  geoCache.set(`${q}|${topStyle}`, out);
  return out;
}

// --- marka -------------------------------------------------------------------

/** Tata letak bermerek per livery tank; tanpa entri = hanya nomor & stiker. */
const TANK_BRAND: Record<string, 'seaco' | 'eagle' | 'itm' | 'raffles' | 'falcon' | 'exsif' | 'cronos' | 'samudera' | 'trifleet'> = {
  // Trifleet Leasing: "trifleet" hijau tua (aksen merah di t terakhir) +
  // "LEASING EXCELLENCE" di badan kiri atas & kepala tank, rangka merah bata (foto asli).
  TRIFLEET_TANK: 'trifleet',
  // SAMUDERA: bendera merah-putih berhuruf S + "SAMUDERA" serif hitam besar di
  // badan putih, rangka merah marun (foto asli tank SLZU).
  SAMUDERA_TANK: 'samudera',
  // CRONOS: pita navy bersudut bulat bergaris tepi putih, "CRONOS" putih serif
  // tegak di badan; kotak hitam berlogo kuda laut di kepala (foto asli).
  CRONOS_TANK: 'cronos',
  // EXSIF Worldwide: pita navy melengkung berhuruf "EXSIF" putih tegak di badan
  // kiri, kotak navy "EXSIF WORLDWIDE" di kepala tank (foto asli, tank CIMC).
  EXSIF_TANK: 'exsif',
  SEACO_TANK: 'seaco',
  EAGLE_TANK: 'eagle',
  // E-Way Alliance: logo "iTM" (bola bergaris biru + huruf biru tua).
  EWAY_TANK: 'itm',
  // Raffles Lease: lingkaran merah "rL" + RAFFLES di badan kiri atas & kepala tank.
  RAFFLES_TANK: 'raffles',
  // Falcon Lease: burung falcon biru tua-oranye + "falcon lease" di badan kiri & kepala.
  FALCON_TANK: 'falcon',
};

/** Rangka bermerek; tanpa entri = biru tua bawaan (FRAME_COLOR). */
const TANK_FRAME: Record<string, string> = {
  // Eagletainer: rangka biru terang (foto asli).
  EAGLE_TANK: '#1E56D2',
  // E-Way Alliance: biru sedikit lebih gelap dan hangat dari Eagletainer (foto asli).
  EWAY_TANK: '#2560B8',
  // Raffles Lease: rangka kuning cerah (foto asli).
  RAFFLES_TANK: '#F2C318',
  // Falcon Lease: rangka biru tua (foto asli).
  FALCON_TANK: '#1F2B57',
  // CRONOS: rangka biru terang (foto asli).
  CRONOS_TANK: '#2E6FC6',
  // EXSIF: rangka biru royal (foto asli).
  EXSIF_TANK: '#2340A6',
  // Samudera: rangka merah marun (foto asli).
  SAMUDERA_TANK: '#8C2232',
  // Trifleet: rangka merah bata (foto asli).
  TRIFLEET_TANK: '#A13A2C',
};

const EXSIF_NAVY = '#1F2C78';

/**
 * Logo Samudera di badan tank (foto asli): bendera lima pita merah-putih
 * selebar ±0,74 m dengan "S" serif hitam di atasnya, mulai 0,2 m dari awal
 * silinder, lalu "SAMUDERA" serif hitam (tinggi kapital ±0,37 m) selebar ±2,85 m,
 * di tengah tinggi pita.
 */
function drawSamuderaTank(g: CanvasRenderingContext2D, m: (v: number) => number, ink: string) {
  const cy = m(BAND_H * 0.5);
  const fx = m(hx - XC + 0.2);
  const fw = m(0.74);
  const fh = m(0.44);
  const fy = cy - fh / 2;
  g.save();
  const band = fh / 5;
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i % 2 === 0 ? '#D8232A' : '#FFFFFF';
    g.fillRect(fx, fy + i * band, fw, band + 0.5);
  }
  g.fillStyle = ink;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'center';
  g.font = `700 ${fh * 1.15}px 'Times New Roman', Georgia, serif`;
  const s = g.measureText('S');
  g.fillText('S', fx + fw * 0.45, cy + (s.actualBoundingBoxAscent - s.actualBoundingBoxDescent) / 2);
  // Tulisan merek direnggangkan sampai ±3 m.
  const word = 'SAMUDERA';
  const x1 = fx + fw + m(0.4);
  const span = m(2.85);
  let px = m(0.52);
  const font = (p: number) => `600 ${p}px Optima, Candara, 'Palatino Linotype', 'Book Antiqua', Georgia, serif`;
  g.font = font(px);
  const cap = g.measureText('S').actualBoundingBoxAscent || px * 0.7;
  px *= m(0.37) / cap;
  g.font = font(px);
  const w = g.measureText(word).width;
  if (w > span) {
    px *= span / w;
    g.font = font(px);
  }
  const t = g.measureText(word);
  const extra = Math.max(0, (span - t.width) / (word.length - 1));
  const base = cy + (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2;
  g.textAlign = 'left';
  let x = x1;
  for (const ch of word) {
    g.fillText(ch, x, base);
    x += g.measureText(ch).width + extra;
  }
  g.restore();
}

/**
 * Pita EXSIF di badan: pita navy tegak yang sedikit melengkung (mengikuti
 * lengkung tabung di foto), huruf E-X-S-I-F putih tebal bersusun tegak,
 * "WORLDWIDE" dan www.exsif.com kecil di bawahnya. (x, top) = kiri atas,
 * w = lebar pita, h = tinggi pita.
 */
function drawExsifBand(g: CanvasRenderingContext2D, x: number, top: number, w: number, h: number) {
  const bow = w * 0.35; // lengkungan pita
  g.save();
  g.fillStyle = EXSIF_NAVY;
  g.beginPath();
  g.moveTo(x, top);
  g.lineTo(x + w, top);
  g.quadraticCurveTo(x + w + bow, top + h / 2, x + w, top + h);
  g.lineTo(x, top + h);
  g.quadraticCurveTo(x + bow, top + h / 2, x, top);
  g.closePath();
  g.fill();
  g.fillStyle = '#FFFFFF';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const letters = ['E', 'X', 'S', 'I', 'F'];
  const area = h * 0.74;
  const pitch = area / letters.length;
  const px = Math.min(pitch * 0.82, w * 0.62);
  g.font = `700 ${px}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  const cap = g.measureText('E').actualBoundingBoxAscent || px * 0.72;
  letters.forEach((ch, i) => {
    const yy = top + h * 0.05 + i * pitch + (pitch - cap) / 2 + cap;
    // Ikuti lengkung pita: geser ke kanan di tengah.
    const tt = (yy - top) / h;
    g.fillText(ch, x + w / 2 + bow * 0.5 * 4 * tt * (1 - tt), yy);
  });
  g.font = `600 ${w * 0.13}px 'Segoe UI', Arial, sans-serif`;
  g.fillText('WORLDWIDE', x + w / 2 + bow * 0.25, top + h * 0.9);
  g.font = `500 ${w * 0.1}px 'Segoe UI', Arial, sans-serif`;
  g.fillText('www.exsif.com', x + w / 2, top + h * 0.97);
  g.restore();
}

/** Pita CRONOS tank: navy bersudut bulat, garis tepi putih tipis, huruf serif putih tegak. */
function drawCronosTankBand(g: CanvasRenderingContext2D, x: number, top: number, w: number, h: number) {
  g.save();
  g.fillStyle = '#1F2D6E';
  roundRect(g, x, top, w, h, w * 0.45);
  g.fill();
  g.strokeStyle = '#FFFFFF';
  g.lineWidth = Math.max(1, w * 0.035);
  roundRect(g, x + w * 0.09, top + w * 0.09, w * 0.82, h - w * 0.18, w * 0.38);
  g.stroke();
  g.fillStyle = '#FFFFFF';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const letters = ['C', 'R', 'O', 'N', 'O', 'S'];
  const t0 = top + w * 0.4;
  const pitch = (h - w * 0.8) / letters.length;
  const px = Math.min(pitch * 0.86, w * 0.55);
  g.font = `700 ${px}px Georgia, 'Times New Roman', serif`;
  const cap = g.measureText('C').actualBoundingBoxAscent || px * 0.72;
  letters.forEach((ch, i) => g.fillText(ch, x + w / 2, t0 + i * pitch + (pitch - cap) / 2 + cap));
  g.restore();
}

/** Kotak hitam CRONOS di kepala tank: kuda laut putih di atas, "CRONOS" putih di bawah. */
function drawCronosTankBox(g: CanvasRenderingContext2D, x: number, y: number, w: number) {
  g.save();
  g.fillStyle = '#16181B';
  g.fillRect(x, y, w, w);
  g.strokeStyle = '#FFFFFF';
  g.lineWidth = Math.max(1, w * 0.04);
  g.beginPath();
  g.arc(x + w * 0.45, y + w * 0.32, w * 0.12, Math.PI * 0.9, Math.PI * 2.2);
  g.quadraticCurveTo(x + w * 0.62, y + w * 0.5, x + w * 0.52, y + w * 0.62);
  g.stroke();
  g.fillStyle = '#FFFFFF';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `700 ${w * 0.2}px Georgia, 'Times New Roman', serif`;
  g.fillText('CRONOS', x + w / 2, y + w * 0.9, w * 0.9);
  g.restore();
}

/** Kotak navy EXSIF di kepala tank: "EXSIF" + garis biru muda + WORLDWIDE + www.exsif.com. */
function drawExsifBox(g: CanvasRenderingContext2D, x: number, y: number, w: number) {
  const h = w * 1.12;
  g.save();
  g.fillStyle = EXSIF_NAVY;
  g.fillRect(x, y, w, h);
  g.fillStyle = '#FFFFFF';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `700 ${w * 0.27}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  g.fillText('EXSIF', x + w / 2, y + h * 0.42);
  g.fillStyle = '#5BA7E0';
  g.fillRect(x + w * 0.1, y + h * 0.46, w * 0.8, Math.max(1, h * 0.02));
  g.fillStyle = '#FFFFFF';
  g.font = `600 ${w * 0.11}px 'Segoe UI', Arial, sans-serif`;
  g.fillText('WORLDWIDE', x + w / 2, y + h * 0.58);
  g.font = `600 ${w * 0.1}px 'Segoe UI', Arial, sans-serif`;
  g.fillText('www.exsif.com', x + w / 2, y + h * 0.86);
  g.restore();
}

/**
 * Logo "iTM" E-Way Alliance: bola dari pita-pita melengkung biru (terang di
 * kiri atas, gelap di kanan bawah) dengan celah putih, terbuka ke kanan,
 * lalu huruf "iTM" biru tua tebal. (cx, cy) = tengah seluruh logo, h = tinggi
 * huruf kapital.
 */
/**
 * Logo Raffles Lease: lingkaran merah, "rL" putih tebal membulat di tengah,
 * "RAFFLES" putih kecil di bawahnya. (cx, cy) = pusat, r = jari-jari.
 */
function drawRafflesLogo(g: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  g.save();
  g.fillStyle = '#D8262F';
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#FFFFFF';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `800 ${r * 1.02}px 'Arial Rounded MT Bold', 'Segoe UI', Arial, sans-serif`;
  g.fillText('rL', cx, cy + r * 0.24);
  g.font = `800 ${r * 0.27}px 'Segoe UI', Arial, sans-serif`;
  g.fillText('RAFFLES', cx, cy + r * 0.62);
  g.restore();
}

const FALCON_NAVY = '#1F2A55';
const FALCON_ORANGE = '#E2582C';

/**
 * Burung falcon menukik dengan sayap terangkat: badan & sayap jauh biru tua,
 * sayap dekat oranye bergaris tepi biru tua. (x, y) = pojok kiri atas kotak
 * w × h (perbandingan ±1,45 : 1).
 */
function drawFalconBird(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const P = (u: number, v: number): [number, number] => [x + u * w, y + v * h];
  const path = (pts: [number, number][], curve = true) => {
    g.beginPath();
    g.moveTo(...pts[0]);
    if (!curve) for (const p of pts.slice(1)) g.lineTo(...p);
    else for (let i = 1; i < pts.length - 1; i += 2) g.quadraticCurveTo(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    g.closePath();
  };
  g.save();
  // Sayap jauh (biru tua), terangkat ke kiri atas.
  g.fillStyle = FALCON_NAVY;
  path([P(0.36, 0.5), P(0.18, 0.28), P(0.0, 0.2), P(0.14, 0.4), P(0.3, 0.6)]);
  g.fill();
  // Badan + ekor (biru tua), miring ke kanan bawah.
  path([P(0.16, 0.5), P(0.3, 0.42), P(0.5, 0.55), P(0.72, 0.7), P(0.95, 0.86), P(0.72, 0.95), P(0.52, 0.8), P(0.3, 0.72), P(0.16, 0.5)]);
  g.fill();
  // Kepala & paruh.
  g.beginPath();
  g.arc(...P(0.17, 0.5), h * 0.075, 0, Math.PI * 2);
  g.fill();
  path([P(0.12, 0.47), P(0.06, 0.5), P(0.1, 0.56)], false);
  g.fill();
  // Cakar terjulur ke bawah.
  g.strokeStyle = FALCON_NAVY;
  g.lineWidth = Math.max(1, h * 0.04);
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(...P(0.42, 0.72));
  g.lineTo(...P(0.36, 0.92));
  g.moveTo(...P(0.5, 0.76));
  g.lineTo(...P(0.47, 0.96));
  g.stroke();
  // Sayap dekat (oranye) terangkat tinggi ke kanan atas, ujung berbulu.
  g.fillStyle = FALCON_ORANGE;
  g.beginPath();
  g.moveTo(...P(0.34, 0.58));
  g.quadraticCurveTo(...P(0.55, 0.3), ...P(0.97, 0.0));
  g.lineTo(...P(0.9, 0.12));
  g.lineTo(...P(0.99, 0.13));
  g.lineTo(...P(0.88, 0.25));
  g.lineTo(...P(0.96, 0.28));
  g.lineTo(...P(0.82, 0.38));
  g.quadraticCurveTo(...P(0.62, 0.55), ...P(0.5, 0.66));
  g.closePath();
  g.fill();
  g.strokeStyle = FALCON_NAVY;
  g.lineWidth = Math.max(1, h * 0.025);
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
}

const TRIFLEET_GREEN = '#1F4A43';
const TRIFLEET_RED = '#D8342A';

/**
 * Logo Trifleet: "trifleet" huruf kecil tebal hijau tua dengan bendera merah
 * miring di puncak "t" terakhir, lalu "LEASING EXCELLENCE" kecil berjarak di
 * bawahnya. `left` = tepi kiri, `base` = garis dasar "trifleet", `w` =
 * lebar kata "trifleet".
 */
function drawTrifleetLogo(g: CanvasRenderingContext2D, left: number, base: number, w: number) {
  g.save();
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const font = (px: number) => `700 ${px}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  let px = w / 4;
  g.font = font(px);
  px *= w / g.measureText('trifleet').width;
  g.font = font(px);
  g.fillStyle = TRIFLEET_GREEN;
  g.fillText('trifle', left, base);
  const head = g.measureText('trifle').width;
  g.fillText('e', left + head, base);
  const tx = left + head + g.measureText('e').width;
  g.fillText('t', tx, base);
  // Bendera merah: jajaran genjang miring ke kanan di puncak "t" terakhir.
  const t = g.measureText('t');
  const top = base - (t.actualBoundingBoxAscent || px * 0.72);
  const fw = t.width * 0.75;
  const fh = px * 0.2;
  g.fillStyle = TRIFLEET_RED;
  g.beginPath();
  g.moveTo(tx + t.width * 0.45, top);
  g.lineTo(tx + t.width * 0.45 + fw, top - fh * 0.35);
  g.lineTo(tx + t.width * 0.45 + fw, top + fh * 0.65);
  g.lineTo(tx + t.width * 0.45, top + fh);
  g.closePath();
  g.fill();
  // Tagline selebar kata, huruf kapital berjarak.
  g.fillStyle = TRIFLEET_GREEN;
  const tag = 'LEASING EXCELLENCE';
  const tp = px * 0.2;
  g.font = `600 ${tp}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  const tw = g.measureText(tag).width;
  const extra = Math.max(0, (w - tw) / (tag.length - 1));
  let x = left + px * 0.02;
  for (const ch of tag) {
    g.fillText(ch, x, base + px * 0.36);
    x += g.measureText(ch).width + extra;
  }
  g.restore();
}

/**
 * Logo Trifleet di kepala tank: "TRIFLEET" kapital tebal hitam dengan aksen
 * merah miring sesudah "L", "LEASING EXCELLENCE" tipis berjarak, lalu
 * "WWW.TRIFLEET.COM" merah — rata tengah pada `cx`. `base` = garis dasar
 * "TRIFLEET", `w` = lebarnya.
 */
function drawTrifleetHead(g: CanvasRenderingContext2D, cx: number, base: number, w: number) {
  g.save();
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const font = (px: number) => `800 ${px}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  let px = w / 5;
  g.font = font(px);
  const gapW = () => px * 0.28;
  const width = () => g.measureText('TRIFL').width + gapW() + g.measureText('EET').width;
  px *= w / width();
  g.font = font(px);
  const cap = g.measureText('T').actualBoundingBoxAscent || px * 0.72;
  let x = cx - w / 2;
  g.fillStyle = '#1c1e20';
  g.fillText('TRIFL', x, base);
  x += g.measureText('TRIFL').width;
  // Aksen merah: jajaran genjang miring di separuh atas, di antara L dan E.
  const aw = gapW();
  g.fillStyle = TRIFLEET_RED;
  g.beginPath();
  g.moveTo(x + aw * 0.1, base - cap * 0.45);
  g.lineTo(x + aw * 0.9, base - cap * 0.75);
  g.lineTo(x + aw * 0.9, base - cap * 0.55);
  g.lineTo(x + aw * 0.1, base - cap * 0.25);
  g.closePath();
  g.fill();
  g.fillStyle = '#1c1e20';
  g.fillText('EET', x + aw, base);
  // Dua baris kecil di bawahnya, rata tengah.
  g.textAlign = 'center';
  g.fillStyle = '#3a3d40';
  g.font = `400 ${px * 0.22}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  g.fillText('L E A S I N G   E X C E L L E N C E', cx, base + px * 0.42, w * 0.95);
  g.fillStyle = TRIFLEET_RED;
  g.font = `700 ${px * 0.2}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  g.fillText('WWW.TRIFLEET.COM', cx, base + px * 0.72, w * 0.8);
  g.restore();
}

/**
 * Logo Falcon Lease bertumpuk, rata kiri pada `left`: burung, "falcon" biru
 * tua, "lease" oranye, lalu (opsional) "A Sasser Family Company" kecil.
 * `top` = tepi atas burung, `size` = tinggi huruf "falcon".
 */
function drawFalconLogo(g: CanvasRenderingContext2D, left: number, top: number, size: number, tagline: boolean) {
  g.save();
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const font = (px: number) => `500 ${px}px 'Segoe UI', 'Myriad Pro', 'Helvetica Neue', Arial, sans-serif`;
  const px = size / 0.72;
  g.font = font(px);
  const wordW = g.measureText('falcon').width;
  const birdW = wordW * 0.82;
  const birdH = birdW / 1.45;
  drawFalconBird(g, left + wordW * 0.05, top, birdW, birdH);
  let base = top + birdH + size * 1.25;
  g.fillStyle = FALCON_NAVY;
  g.fillText('falcon', left, base);
  base += size * 1.18;
  g.fillStyle = FALCON_ORANGE;
  g.fillText('lease', left + wordW * 0.12, base);
  if (tagline) {
    base += size * 0.62;
    g.fillStyle = FALCON_NAVY;
    g.font = font(px * 0.24);
    g.fillText('A Sasser Family Company', left + wordW * 0.02, base);
  }
  g.restore();
}

function drawItmLogo(g: CanvasRenderingContext2D, cx: number, cy: number, h: number, ink: string) {
  g.save();
  const font = (p: number) => `800 ${p}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
  const px = h / 0.72;
  g.font = font(px);
  g.textBaseline = 'alphabetic';
  const word = 'iTM';
  const textW = g.measureText(word).width;
  const r = h * 0.78; // jari-jari bola
  const gap = h * 0.32;
  const total = 2 * r + gap + textW;
  const left = cx - total / 2;

  // --- bola bergaris ---
  const bx = left + r;
  const by = cy;
  g.save();
  g.beginPath();
  g.arc(bx, by, r, 0, Math.PI * 2);
  g.clip();
  g.translate(bx, by);
  g.rotate(-0.42);
  const bands = 6;
  const bandH = (2 * r) / bands;
  const colors = ['#9BD8F2', '#6EC1EC', '#45A6E2', '#2C8AD6', '#1E6FC4', '#1B57AA'];
  for (let i = 0; i < bands; i++) {
    g.fillStyle = colors[i];
    // Pita melengkung: elips gepeng, makin ke bawah makin ke kanan.
    g.beginPath();
    g.ellipse(-r * 0.15 + i * r * 0.05, -r + bandH * (i + 0.5), r * 1.25, bandH * 0.36, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  // Bagian kanan bola "terbuka": dipotong lengkung berwarna badan.
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(bx + r * 0.95, by + r * 0.05, r * 0.62, 0, Math.PI * 2);
  g.fill();
  g.restore();

  // --- "iTM" ---
  g.fillStyle = ink;
  const tx = left + 2 * r + gap;
  const base = cy + h / 2;
  g.fillText(word, tx, base);
  g.restore();
}

/** Baris teks kecil abu (panduan operasi) — terbaca sebagai blok teks. */
function textBlock(g: CanvasRenderingContext2D, x: number, y: number, w: number, lines: number, h: number) {
  const words = ['CONNECT', 'AIR', 'VALVE', 'OUTLET', 'BEFORE', 'LOADING', 'ENSURE', 'MAX', 'PRESSURE', 'DISCHARGE', 'STEAM', 'CLOSED'];
  g.save();
  g.fillStyle = '#4a4f55';
  g.font = `600 ${h}px ${NARROW}`;
  for (let i = 0; i < lines; i++) {
    let t = `${i + 1}. `;
    let k = i * 3;
    while (g.measureText(t).width < w * (0.75 + ((i * 37) % 25) / 100)) t += words[k++ % words.length] + ' ';
    g.fillText(t, x, y + i * h * 1.45);
  }
  g.restore();
}

/**
 * Nama merek yang ditulis di kode, warna = warna tulisan livery. Dipakai
 * merek tanpa berkas logo (K Line, CTP) dan merek yang logonya TEGAK (SPIL,
 * Tanto) — logo tegak di pita tabung yang melebar menjadi terlalu kecil.
 */
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "'Arial Black', Arial, 'Segoe UI', sans-serif";
const TANK_TEXT: Record<string, { text: string; font: string }> = {
  KLINE_TANK: { text: '“K” LINE', font: SERIF },
  CTP_TANK: { text: 'CTP', font: SERIF },
  SPIL_TANK: { text: 'SPIL', font: SANS },
  TANTO_TANK: { text: 'TANTO', font: SANS },
};

function drawMarkings(A: Atlas, liv: Livery): { canvas: HTMLCanvasElement; zones: CodeZone[]; pending: PendingLogo[] } {
  const zones: CodeZone[] = [];
  const pending: PendingLogo[] = [];
  const cv = document.createElement('canvas');
  cv.width = A.w;
  cv.height = A.h;
  const g = cv.getContext('2d')!;
  const INK = liv.textColor;
  g.fillStyle = INK;
  g.strokeStyle = INK;
  g.textBaseline = 'top';
  const brand = TANK_BRAND[liv.code];

  // ---- pita samping (meter → px). x dari ujung kiri, y dari tepi atas pita.
  const k = A.w / L;
  const m = (v: number) => v * k;
  const x0 = hx - XC; // awal silinder

  // Nomor kanan atas & kode ISO.
  const codeH = m(0.13);
  const right = m(L - x0 - 1.0);
  drawCode(g, zones, right, m(0.2), codeH, true);
  addZone(zones, right - m(1.05), m(0.2) + codeH * 1.5, codeH, MAP.iso);

  // Stiker CAUTION kuning dan wajik kecil.
  const cx0 = m(L - x0 - 0.88);
  g.fillStyle = '#F3C316';
  g.fillRect(cx0, m(0.18), m(0.42), m(0.36));
  g.fillStyle = '#1c1e20';
  g.font = `bold ${m(0.06)}px ${NARROW}`;
  g.textAlign = 'center';
  ['CAUTION', `9'6" HIGH`, `8' WIDE`, 'CONTAINER'].forEach((t, i) => g.fillText(t, cx0 + m(0.21), m(0.22 + i * 0.075)));
  g.textAlign = 'left';
  g.fillStyle = '#F3C316';
  g.save();
  g.translate(cx0 - m(0.2), m(0.42));
  g.rotate(Math.PI / 4);
  g.fillRect(-m(0.05), -m(0.05), m(0.1), m(0.1));
  g.restore();

  if (brand === 'seaco') {
    // "seaco" merah, huruf kecil tebal membulat, kiri atas pita.
    g.fillStyle = '#D3232A';
    g.textBaseline = 'alphabetic';
    const px = m(0.5);
    g.font = `800 ${px}px 'Arial Rounded MT Bold', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
    g.fillText('seaco', m(x0 + 0.45), m(0.25) + px * 0.75);
    g.fillStyle = '#2b2f34';
    g.font = `600 ${m(0.085)}px 'Segoe UI', Arial, sans-serif`;
    g.fillText('www.seacoglobal.com', m(x0 + 0.48), m(0.25) + px * 0.75 + m(0.17));
    g.textBaseline = 'top';
  } else if (brand === 'eagle') {
    // "EAGLETAINER" biru tebal berjarak lebar, besar di tengah pita tabung.
    g.save();
    g.fillStyle = liv.textColor;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    const word = 'EAGLETAINER';
    let px = m(0.64);
    const font = (p: number) => `800 ${p}px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
    g.font = font(px);
    const track = () => px * 0.06;
    const widthOf = () => [...word].reduce((s, ch) => s + g.measureText(ch).width + track(), -track());
    const avail = m(L - 2 * x0 - 1.2) * 0.72;
    if (widthOf() > avail) {
      px *= avail / widthOf();
      g.font = font(px);
    }
    const cap = g.measureText('E').actualBoundingBoxAscent || px * 0.72;
    let x = m(L / 2 - 0.15) - widthOf() / 2;
    const base = m(BAND_H * 0.5) + cap / 2;
    g.textAlign = 'left';
    for (const ch of word) {
      g.fillText(ch, x, base);
      x += g.measureText(ch).width + track();
    }
    g.restore();
  } else if (brand === 'cronos') {
    // Pita tegak di sepertiga kiri tabung (foto asli).
    drawCronosTankBand(g, m(x0 + 1.15), m(0.12), m(0.5), m(BAND_H - 0.24));
  } else if (brand === 'exsif') {
    // Pita tegak di sepertiga kiri tabung, hampir setinggi pita cetak.
    drawExsifBand(g, m(x0 + 0.95), m(0.06), m(0.62), m(BAND_H - 0.12));
  } else if (brand === 'samudera') {
    drawSamuderaTank(g, m, liv.textColor);
  } else if (brand === 'trifleet') {
    drawTrifleetLogo(g, m(x0 + 0.55), m(0.62), m(1.0));
  } else if (brand === 'falcon') {
    drawFalconLogo(g, m(x0 + 0.45), m(0.18), m(0.26), true);
  } else if (brand === 'raffles') {
    drawRafflesLogo(g, m(x0 + 0.85), m(0.62), m(0.42));
  } else if (brand === 'itm') {
    drawItmLogo(g, m(L / 2 - 0.1), m(BAND_H * 0.5), m(0.82), liv.textColor);
  } else if (TANK_TEXT[liv.code]) {
    const t = TANK_TEXT[liv.code];
    g.fillStyle = liv.textColor;
    g.textBaseline = 'alphabetic';
    g.font = `700 ${m(0.42)}px ${t.font}`;
    g.fillText(t.text, m(x0 + 0.45), m(0.7));
    g.textBaseline = 'top';
  } else if (liv.logoFile && liv.logoPos !== 'NONE') {
    // Logo berkas agen di tempat yang sama dengan "seaco": kiri atas pita.
    // Dimuat menyusul; papan latar otomatis bila kontrasnya kurang.
    pending.push({ file: liv.logoFile, cx: m(x0 + 1.35), cy: m(0.52), w: m(1.9), h: m(0.55), body: liv.bodyColor, ink: liv.textColor });
  }

  // Blok teks panduan operasi kiri & kanan bawah, rambu dilarang forklift.
  // Falcon Lease: area kiri bawah kosong di foto (logo bertumpuk sampai bawah).
  if (brand !== 'falcon') textBlock(g, m(x0 + 0.42), m(BAND_H - 0.62), m(1.5), 7, m(0.035));
  textBlock(g, m(L - x0 - 2.1), m(BAND_H - 0.66), m(1.4), 7, m(0.035));
  const sx = m(L / 2 + 0.2);
  const sy = m(BAND_H - 0.45);
  const sr = m(0.12);
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(sx, sy, sr, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1c1e20';
  g.fillRect(sx - sr * 0.5, sy - sr * 0.1, sr * 0.7, sr * 0.35);
  g.fillRect(sx + sr * 0.15, sy - sr * 0.45, sr * 0.1, sr * 0.7);
  g.strokeStyle = '#D3232A';
  g.lineWidth = sr * 0.16;
  g.beginPath();
  g.arc(sx, sy, sr, 0, Math.PI * 2);
  g.moveTo(sx - sr * 0.7, sy - sr * 0.7);
  g.lineTo(sx + sr * 0.7, sy + sr * 0.7);
  g.stroke();

  // ---- kepala ujung +X (2R × 2R). u dari kiri, t dari atas, dalam meter.
  const s = A.doorW / (2 * R);
  const ex = (u: number) => u * s;
  const ey = (t: number) => A.side + t * s;
  g.fillStyle = INK;
  g.strokeStyle = INK;
  if (brand === 'seaco') {
    g.font = `italic 800 ${ex(0.09)}px 'Segoe UI', Arial, sans-serif`;
    g.fillText('NT', ex(1.1), ey(0.38));
    g.font = `italic 600 ${ex(0.09)}px 'Segoe UI', Arial, sans-serif`;
    g.fillText('tank', ex(1.1) + g.measureText('NT ').width * 1.1, ey(0.38));
  }
  const ec = drawCode(g, zones, ex(0.62), ey(0.52), ex(0.11), false);
  addZone(zones, ec.x0, ey(0.69), ex(0.11), MAP.iso);
  g.fillStyle = INK;
  drawWeightTable(
    g,
    [
      ['MGW', '36000 kg', '79365 lb'],
      ['TARE', '3850 kg', '8488 lb'],
    ],
    ex(0.62),
    ex(1.05),
    ex(1.32),
    ey(0.88),
    ex(0.045),
    ex(0.06),
  );
  if (brand === 'seaco') {
    g.font = `600 ${ex(0.04)}px ${NARROW}`;
    g.fillText('Seaco SRL', ex(0.62), ey(1.04));
    g.fillText('Bridgetown, Barbados', ex(0.62), ey(1.09));
  }
  if (brand === 'raffles') drawRafflesLogo(g, ex(R), ey(R * 1.2), ex(0.22));
  // CRONOS: kotak hitam berlogo di kiri bawah nomor (foto asli).
  if (brand === 'cronos') drawCronosTankBox(g, ex(0.95), ey(0.9), ex(0.34));
  // EXSIF: kotak navy di kanan tabel berat (foto asli).
  if (brand === 'exsif') drawExsifBox(g, ex(1.42), ey(0.84), ex(0.42));
  // Falcon Lease: logo kecil bertumpuk di tengah-bawah kepala (kiri tertutup kotak dokumen).
  if (brand === 'falcon') drawFalconLogo(g, ex(R - 0.24), ey(1.16), ex(0.12), false);
  // Trifleet: logo kapital di bawah tengah kepala, di bawah tabel berat & segitiga (foto sisi ujung asli).
  if (brand === 'trifleet') drawTrifleetHead(g, ex(R - 0.05), ey(1.42), ex(0.78));
  // Pelat data biru-putih dan segitiga bahaya listrik kuning.
  g.fillStyle = '#2a3f7a';
  roundRect(g, ex(0.38), ey(1.0), ex(0.2), ex(0.12), ex(0.01));
  g.fill();
  g.fillStyle = '#ffffff';
  g.fillRect(ex(0.4), ey(1.02), ex(0.16), ex(0.03));
  // EXSIF: segitiga di kanan nomor (kanan bawahnya kotak logo).
  const tx = ex(brand === 'exsif' ? 1.62 : 1.5);
  const ty = ey(brand === 'exsif' ? 0.6 : 1.06);
  const tr = ex(0.11);
  g.fillStyle = '#F3C316';
  g.beginPath();
  g.moveTo(tx, ty - tr);
  g.lineTo(tx + tr * 1.1, ty + tr * 0.8);
  g.lineTo(tx - tr * 1.1, ty + tr * 0.8);
  g.closePath();
  g.fill();
  g.strokeStyle = '#1c1e20';
  g.lineWidth = tr * 0.1;
  g.stroke();
  g.fillStyle = '#1c1e20';
  g.beginPath();
  g.moveTo(tx + tr * 0.1, ty - tr * 0.55);
  g.lineTo(tx - tr * 0.25, ty + tr * 0.15);
  g.lineTo(tx + tr * 0.05, ty + tr * 0.1);
  g.lineTo(tx - tr * 0.12, ty + tr * 0.65);
  g.lineTo(tx + tr * 0.28, ty - tr * 0.05);
  g.lineTo(tx - tr * 0.02, ty);
  g.closePath();
  g.fill();

  return { canvas: cv, zones, pending };
}

const marksCache = new Map<string, Marks>();
function marksTexture(A: Atlas, liv: Livery): Marks {
  const key = liveryKey(liv);
  const hit = marksCache.get(key);
  if (hit) return hit;
  const { canvas, zones, pending } = drawMarkings(A, liv);
  const out = makeMarks(canvas, zones, A, pending);
  marksCache.set(key, out);
  return out;
}

// --- model -------------------------------------------------------------------

type Variant = 'tint' | 'plain';
const modelCache = new Map<string, InstancedModel>();

/**
 * Model instanced ISO tank realistis untuk satu livery (cat tabung, marka).
 * Hanya parts20: tank di lapangan selalu 20ft.
 */
export function realisticTankModel(variant: Variant, liv: Livery, quality: Quality = 'yard'): InstancedModel {
  const cacheKey = `${variant}|${quality}|${liveryKey(liv)}`;
  const hit = modelCache.get(cacheKey);
  if (hit) return hit;
  const geo = buildGeometry(quality, TANK_TOP[liv.code] ?? 'basic');
  // Cladding tank bersih, tanpa belang & bintik karat peta cat GP — jadi
  // tanpa map, dan tanpa koreksi rata-rata peta itu.
  const { normal } = paintMaps();
  const paintColor = new THREE.Color();
  if (variant === 'plain') paintColor.set(liv.bodyColor);
  else paintColor.setRGB(TARGET_LINEAR, TARGET_LINEAR, TARGET_LINEAR, THREE.LinearSRGBColorSpace);

  // Cladding tabung: cat putih semi-gloss, sorotan lebih tajam dari GP.
  const paint = new THREE.MeshPhongMaterial({
    color: paintColor,
    normalMap: quality === 'inspect' ? normal : null,
    normalScale: new THREE.Vector2(0.25, 0.25),
    shininess: 55,
    specular: new THREE.Color('#4a5058'),
  });
  withMarkings(paint, marksTexture(geo.atlas, liv), liv.textColor);
  const frame = new THREE.MeshPhongMaterial({
    color: new THREE.Color(TANK_FRAME[liv.code] ?? FRAME_COLOR),
    shininess: 30,
    specular: new THREE.Color('#2a3040'),
  });
  const metal = new THREE.MeshPhongMaterial({ color: new THREE.Color(METAL_COLOR), shininess: 70, specular: new THREE.Color('#9aa0a6') });
  const dark = new THREE.MeshPhongMaterial({ color: new THREE.Color('#25282b'), shininess: 10, specular: new THREE.Color('#15181b') });

  const model: InstancedModel = {
    parts20: [
      { name: `tank-${liv.code}-paint`, geometry: geo.paint, material: paint },
      { name: `tank-${liv.code}-frame`, geometry: geo.frame, material: frame },
      { name: `tank-${liv.code}-metal`, geometry: geo.metal, material: metal },
      { name: `tank-${liv.code}-dark`, geometry: geo.dark, material: dark },
    ] as ModelPart[],
    parts40: null,
  };
  modelCache.set(cacheKey, model);
  return model;
}

/** Jumlah segitiga satu tank (untuk README / uji). */
export function realisticTankTriangles(quality: Quality = 'yard'): number {
  const g = buildGeometry(quality);
  return triangleCount(g.paint) + triangleCount(g.frame) + triangleCount(g.metal) + triangleCount(g.dark);
}
