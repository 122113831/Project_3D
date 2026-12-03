import type { BayProfile, Berth, OnboardBox, Vessel } from './types';

/**
 * Geometri dermaga — fungsi murni (tanpa three.js), supaya bisa diuji.
 *
 * Sumbu dunia lapangan: X mendatar sepanjang blok, Z tegak lurus, Y ke atas,
 * satuan meter. Dermaga diletakkan sejajar sumbu X di sisi -Z lapangan (laut
 * di -Z). Meter dermaga dipetakan 1:1 ke meter dunia, berpusat di tengah X
 * lapangan.
 */

/** Tinggi muka air terhadap lantai lapangan (y = 0): freeboard dermaga ±3,2 m. */
export const WATER_Y = -3.2;
/** Lebar lantai dermaga (apron) dari tepi laut ke arah lapangan. */
export const DECK_WIDTH = 62;
/** Jarak tepi lantai dermaga dari tepi blok terluar lapangan. */
export const YARD_GAP = 18;
/** Jarak lambung kapal ke tepi dermaga (tebal fender). */
export const FENDER_GAP = 2.2;
/** Lebar rel crane STS (gauge) dan jarak rel laut dari tepi dermaga. */
export const RAIL_GAUGE = 30.5;
export const RAIL_SEA_OFFSET = 3;
/** Pitch bay 20ft di kapal (panjang kontainer + celah cell guide). */
export const BAY_PITCH = 6.5;
/** Lebar satu row dan tinggi satu tier di kapal. */
export const ROW_PITCH = 2.5;
export const TIER_PITCH = 2.62;

export type YardBounds = { minX: number; maxX: number; minZ: number; maxZ: number };

/**
 * Kotak pembatas lapangan dari blok-bloknya (sudut yang sudah diputar ikut
 * dihitung). Ukuran pitch diteruskan sebagai argumen supaya fungsi ini tetap
 * murni dan tidak bergantung pada konstanta lapangan.
 */
export function yardBounds(
  blocks: readonly { originX: number; originZ: number; slots: number; rows: number; rot: number }[],
  pitch: { teu: number; row: number },
): YardBounds | null {
  if (!blocks.length) return null;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const b of blocks) {
    const l = b.slots * pitch.teu, w = b.rows * pitch.row;
    const cx = b.originX + l / 2, cz = b.originZ + w / 2;
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    for (const [dx, dz] of [[-l / 2, -w / 2], [l / 2, -w / 2], [l / 2, w / 2], [-l / 2, w / 2]]) {
      // Putaran three.js terhadap sumbu Y: x' = x cos + z sin, z' = -x sin + z cos.
      const x = cx + dx * c + dz * s, z = cz - dx * s + dz * c;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }
  return { minX, maxX, minZ, maxZ };
}

/**
 * Posisi crane STS di sepanjang dermaga.
 *
 * Bila kapal membawa daftar penugasan (`cranes`, dari CORE_ASSIGNED_EQ
 * TYPE_ALAT = CC), crane berdiri di kapal yang DITUGASKAN kepadanya — bila
 * ditugaskan ke beberapa kapal yang sandar, yang masih punya pekerjaan
 * (`jobs`) untuknya didahulukan. Crane tanpa penugasan diam di tengah
 * jangkauan kerjanya (BERTH_CRANE_WA).
 *
 * Tanpa data penugasan sama sekali (skema lain), cara lama: di atas kapal
 * yang tumpang tindih dengan jangkauan kerjanya. Beberapa crane di satu kapal
 * dibagi rata; jarak antar crane minimal `gap` meter.
 */
export function cranePositions(
  cranes: readonly { code: string; from: number; to: number }[],
  vessels: readonly { from: number; to: number; cranes?: readonly string[]; jobs?: readonly { cc: string }[] }[],
  gap = 28,
): Map<string, number> {
  const out = new Map<string, number>();
  const byVessel = new Map<number, string[]>();
  const assigned = vessels.some((v) => v.cranes !== undefined);
  for (const c of cranes) {
    let best = -1;
    if (assigned) {
      let jobs = -1;
      vessels.forEach((v, i) => {
        if (!v.cranes?.includes(c.code)) return;
        const n = v.jobs?.filter((j) => j.cc === c.code).length ?? 0;
        if (n > jobs) { jobs = n; best = i; }
      });
    } else {
      let overlap = 0;
      vessels.forEach((v, i) => {
        const o = Math.min(c.to, v.to) - Math.max(c.from, v.from);
        if (o > overlap) { overlap = o; best = i; }
      });
    }
    if (best < 0) out.set(c.code, (c.from + c.to) / 2);
    else byVessel.set(best, [...(byVessel.get(best) ?? []), c.code]);
  }
  for (const [i, codes] of byVessel) {
    const v = vessels[i];
    codes.forEach((code, k) => {
      const c = cranes.find((x) => x.code === code)!;
      // Ditugaskan: di mana saja sepanjang kapal. Tumpang tindih: dalam jangkauan kerjanya juga.
      const lo = assigned ? v.from + 15 : Math.max(v.from + 15, c.from);
      const hi = assigned ? v.to - 15 : Math.min(v.to - 15, c.to);
      const t = (k + 1) / (codes.length + 1);
      out.set(code, lo <= hi ? lo + (hi - lo) * t : assigned ? (v.from + v.to) / 2 : (c.from + c.to) / 2);
    });
  }
  // Rapikan jarak minimal (urut menurut meter, dorong ke depan).
  const sorted = [...out.entries()].sort((a, b) => a[1] - b[1]);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][1] - sorted[i - 1][1] < gap) sorted[i][1] = sorted[i - 1][1] + gap;
  }
  return new Map(sorted);
}

export type QuayFrame = {
  /** Z tepi laut (muka dermaga). Laut di z < edgeZ. */
  edgeZ: number;
  /** Z sisi darat lantai dermaga. */
  landZ: number;
  /** Rentang meter dermaga yang digambar. */
  minM: number;
  maxM: number;
  /** Meter dermaga → X dunia. */
  x: (meter: number) => number;
};

export function quayFrame(yard: YardBounds, berths: readonly Berth[]): QuayFrame {
  const minM = berths.length ? Math.min(...berths.map((b) => b.from)) : 0;
  const maxM = berths.length ? Math.max(...berths.map((b) => b.to)) : Math.max(300, yard.maxX - yard.minX + 120);
  const cx = (yard.minX + yard.maxX) / 2;
  const mid = (minM + maxM) / 2;
  const landZ = yard.minZ - YARD_GAP;
  return { edgeZ: landZ - DECK_WIDTH, landZ, minM, maxM, x: (m) => cx + (m - mid) };
}

/** Lebar kapal: dari jumlah row terbanyak di profil bay, atau dari panjangnya. */
export function estimateBeam(loa: number, bays: readonly BayProfile[]): number {
  const rows = Math.max(0, ...bays.map((b) => Math.max(b.rowsDeck, b.rowsHold)));
  if (rows > 0) return Math.min(48, rows * ROW_PITCH + 3.4);
  return Math.min(32, Math.max(14, loa / 6.4));
}

export type VesselPose = {
  /** Pusat kapal (garis tengah, muka air). */
  x: number;
  z: number;
  /** Arah haluan: 0 = +X, π = -X. */
  yaw: number;
  /** Ukuran lambung. */
  loa: number;
  beam: number;
  /** Dalam lambung (lunas → dek utama) dan sarat. */
  depth: number;
  draft: number;
  /** Y dek utama (dunia). */
  deckY: number;
};

/**
 * Pose kapal di tambatan. Dermaga di +Z relatif kapal. Untuk haluan +X, sisi
 * kanan (starboard) = +Z (sumbu kanan = maju × atas), jadi sisi S merapat →
 * haluan +X; sisi P merapat → haluan -X.
 */
export function vesselPose(v: Pick<Vessel, 'from' | 'to' | 'loa' | 'beam' | 'draft' | 'side'>, q: QuayFrame): VesselPose {
  const depth = Math.max(8, v.beam * 0.56);
  const draft = Math.min(depth * 0.8, v.draft && v.draft > 0 ? v.draft : depth * 0.6);
  return {
    x: q.x((v.from + v.to) / 2),
    z: q.edgeZ - FENDER_GAP - v.beam / 2,
    yaw: v.side === 'P' ? Math.PI : 0,
    loa: v.loa,
    beam: v.beam,
    depth,
    draft,
    deckY: WATER_Y - draft + depth,
  };
}

/**
 * Rencana ruang muat sepanjang kapal (koordinat lokal: +X = haluan).
 * Bay 20ft ganjil dari haluan (01 paling depan); bay 40ft genap berada di
 * antara dua bay ganjil. Rumah geladak di buritan, di belakang bay terakhir.
 */
export type CargoPlan = {
  /** X lokal pusat bay 20ft berindeks i (bay = 2i + 1). */
  bayX: (bay: number) => number;
  slots: number;
  /** X lokal awal (sisi buritan) rumah geladak dan panjangnya. */
  houseX: number;
  houseLen: number;
  pitch: number;
};

export function cargoPlan(loa: number, bays: readonly BayProfile[], onboard: readonly OnboardBox[]): CargoPlan {
  const maxBay = Math.max(1, ...bays.map((b) => b.bay), ...onboard.map((o) => o.bay));
  const slots = Math.ceil(maxBay / 2);
  const bowClear = Math.max(8, loa * 0.07);
  const houseLen = Math.max(10, loa * 0.09);
  const sternClear = Math.max(6, loa * 0.05);
  const room = loa - bowClear - houseLen - sternClear;
  const pitch = Math.min(BAY_PITCH, room / Math.max(1, slots));
  const bow = loa / 2 - bowClear;
  const bayX = (bay: number) => {
    // 40ft (genap) = tengah dua bay 20ft di kiri-kanannya.
    const i = bay % 2 === 1 ? (bay - 1) / 2 : bay / 2 - 0.5;
    return bow - (i + 0.5) * pitch;
  };
  return { bayX, slots, houseX: bow - slots * pitch - houseLen, houseLen, pitch };
}

/**
 * Row ISO → Z lokal (+Z = kanan kapal). Row 00 di tengah bila ada; ganjil ke
 * kanan, genap ke kiri. Tanpa row 00, row 01/02 masing-masing setengah lebar
 * row dari garis tengah.
 */
export function rowZ(row: number, hasCenter: boolean): number {
  if (row === 0) return 0;
  const k = Math.ceil(row / 2);
  const off = hasCenter ? k * ROW_PITCH : (k - 0.5) * ROW_PITCH;
  return row % 2 === 1 ? off : -off;
}

/** Tier ISO → Y lokal dasar kontainer, relatif dek utama. Dek 80+, palka 02+. */
export function tierY(tier: number, holdDepth: number): number {
  if (tier >= 80) return 0.7 + ((tier - 82) / 2) * TIER_PITCH; // di atas tutup palka
  return -holdDepth + ((tier - 2) / 2) * TIER_PITCH;
}

/** Hash angka deterministik 0..1 (untuk isian ROB yang sama tiap muat ulang). */
const hash = (a: number, b: number, c: number) => {
  let h = (a * 73856093) ^ (b * 19349663) ^ (c * 83492791);
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

export type RobBox = { bay: number; row: number; tier: number };

/**
 * Kontainer "remain on board" (ROB): muatan transit untuk pelabuhan lain yang
 * memang ada di kapal sungguhan tapi TIDAK tercatat di TOS pelabuhan ini.
 * Diisi deterministik (sama tiap muat ulang) di slot dek yang kosong, makin
 * rendah makin penuh, makin ke pinggir makin rendah tumpukannya, sampai kira-
 * kira `fill` dari kapasitas dek. Ditandai ROB di panel — bukan data.
 */
export function robFill(
  bays: readonly BayProfile[],
  onboard: readonly OnboardBox[],
  hasCenter: boolean,
  seed: number,
  fill = 0.55,
): RobBox[] {
  const taken = new Set(onboard.filter((o) => o.tier >= 80).map((o) => `${o.bay}:${o.row}:${o.tier}`));
  const out: RobBox[] = [];
  for (const b of bays) {
    if (b.bay % 2 === 0) continue; // isian per bay 20ft saja
    const rows: number[] = [];
    if (hasCenter) rows.push(0);
    for (let r = 1; rows.length < b.rowsDeck; r++) rows.push(r);
    const half = Math.max(1, b.rowsDeck / 2);
    for (const row of rows) {
      const edge = Math.min(1, Math.abs(rowZ(row, hasCenter)) / (half * ROW_PITCH));
      const height = Math.round(b.tiersDeck * (1 - 0.45 * edge) * (0.55 + 0.6 * hash(seed, b.bay, row)) * (fill / 0.55));
      for (let t = 0; t < Math.min(b.tiersDeck, height); t++) {
        const tier = 82 + t * 2;
        if (taken.has(`${b.bay}:${row}:${tier}`)) continue;
        out.push({ bay: b.bay, row, tier });
      }
    }
  }
  return out;
}
