/**
 * Penyesuaian aset kapal (public/models/container_ship.glb) ke ukuran kapal
 * di data — fungsi murni, tanpa three.js, supaya bisa diuji.
 *
 * Aset dirancang dengan SATU kontainer 40ft per sel ruang muat: sel-sel itu
 * dibatasi sekat (rak) merah yang menjulang ±1,1–1,6 satuan di atas tutup
 * palka. Ada 16 sel @ ±4,95 satuan: 7 di belakang akomodasi, 9 di depan.
 * Kalau aset cuma diskalakan supaya panjangnya = LOA, satu sel hanya ±9 m —
 * kontainer 40ft (12,19 m) pasti menembus sekat.
 *
 * Jadi beberapa sel di tengah kelompoknya DILIPAT (vertexnya dirapatkan ke
 * sekat sebelumnya) sampai sel yang tersisa cukup lebar untuk 40ft, lalu sisa
 * lambung diskalakan ke LOA. Bentuk haluan, buritan, dan akomodasi tidak
 * tersentuh karena yang dilipat hanya sel di badan sejajar.
 *
 * Angka di bawah DIUKUR dari aset (scratch: ship-racks) dalam koordinat
 * ternormal shipModel.ts: pusat panjang & lebar = 0, lunas y = 0.
 */
export const SHIP_ASSET = {
  length: 91.3,
  minX: -45.65,
  beam: 12.9,
  depth: 9,
  height: 16.9,
  /** Puncak tutup palka (alas kontainer bawaan aset). */
  hatchTop: 7.45,
} as const;

/** Batas sel (posisi sekat), dari buritan ke haluan, per kelompok. */
const AFT_RACKS = [-45.1, -40.3, -35.3, -30.4, -25.4, -20.4, -15.5, -10.7];
const FWD_RACKS = [-2.65, 2.1, 7.1, 12.1, 17.0, 22.0, 27.0, 31.9, 36.8, 41.5];

export type Cell = { a: number; b: number };
/** Sel di dunia: rentang X, Y alas kontainer (relatif muka air), setengah lebar lambung tersempit. */
export type WorldCell = Cell & { deck: number; half: number };

/**
 * Per sel (DIUKUR, scratch: ship-racks): tinggi alas (tutup palka) dan
 * setengah lebar lambung tersempit di sel itu. Badan sejajar: 7,44 / ±6,4.
 * Sel 15 (haluan) alasnya naik ke 7,69 dan lambungnya menyempit sampai 5,24;
 * sel 0 (buritan) menyempit sampai 5,82 di ujung transom.
 */
const CELL_DECK = [7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.44, 7.69];
const CELL_HALF = [5.82, 6.41, 6.38, 6.41, 6.41, 6.38, 6.38, 6.38, 6.38, 6.38, 6.38, 6.38, 6.38, 6.41, 6.22, 5.24];
/**
 * Sel yang dipakai muatan: selebar badan sejajar (≥ 6,2). Sel ujung haluan &
 * buritan yang menyempit tidak dipakai — kontainer di sana tenggelam ke dek
 * dan baris terluarnya menembus sisi lambung. (Bay paling depan di haluan
 * memang sering kosong di kapal sungguhan.)
 */
export const USABLE = CELL_HALF.map((h) => h >= 6.2);
/** 16 sel, indeks 0 = paling buritan. */
export const CELLS: Cell[] = [
  ...AFT_RACKS.slice(1).map((b, i) => ({ a: AFT_RACKS[i], b })),
  ...FWD_RACKS.slice(1).map((b, i) => ({ a: FWD_RACKS[i], b })),
];

/**
 * Urutan sel yang dilipat lebih dulu: tengah kelompok dulu, berselang antara
 * kelompok belakang (0–6) dan depan (7–15); sel di ujung buritan/haluan dan
 * di samping akomodasi paling akhir.
 */
const FOLD_ORDER = [3, 11, 4, 10, 12, 2, 9, 13, 5, 8, 1, 14, 6, 7, 0, 15];

/** Lebar minimum sel di dunia: 40ft + celah sekat. */
export const MIN_CELL = 12.9;
const LEN40 = 12.19;

export type ShipFit = {
  /** Skala dunia per sumbu (setelah pelipatan sel). */
  sx: number;
  sy: number;
  sz: number;
  depth: number;
  draft: number;
  /** Y alas kontainer dek relatif muka air. */
  deckBase: number;
  /** Indeks sel aset yang dilipat (urut naik). */
  folded: number[];
  /** Sel muatan yang tersisa di dunia (X lokal kapal, +X = haluan), urut DARI HALUAN. */
  cells: WorldCell[];
  /** Skala panjang kontainer bila sel masih lebih sempit dari 40ft (1 = ukuran asli). */
  boxScaleX: number;
};

/**
 * X aset → X aset setelah sel `folded` dilipat, sudah dipusatkan ulang.
 * Titik di dalam sel yang dilipat jatuh ke sekat awalnya.
 */
export function foldX(x: number, folded: readonly number[]): number {
  let shift = 0;
  let width = 0;
  for (const i of folded) {
    const { a, b } = CELLS[i];
    width += b - a;
    if (x >= b) shift += b - a;
    else if (x > a) shift += x - a;
  }
  return x - shift + width / 2;
}

/**
 * Ukuran aset untuk satu kapal.
 * @param pairs jumlah pasangan bay (bay 20ft 4k+1 / 40ft 4k+2 / 20ft 4k+3) dari data.
 */
export function shipFit(loa: number, beam: number, draft: number | null, pairs: number): ShipFit {
  const total = CELLS.length;
  const lengthWith = (keep: number) => {
    const folded = FOLD_ORDER.slice(0, total - keep);
    return SHIP_ASSET.length - folded.reduce((s, i) => s + CELLS[i].b - CELLS[i].a, 0);
  };
  const avgCell = CELLS.reduce((s, c) => s + c.b - c.a, 0) / total;
  // Sel sebanyak mungkin yang masih selebar MIN_CELL ...
  let keep = total;
  while (keep > 1 && avgCell * (loa / lengthWith(keep)) < MIN_CELL) keep--;
  // ... tapi sel MUATAN yang tersisa jangan kurang dari jumlah pasangan bay.
  const usableKept = (k: number) => {
    const f = FOLD_ORDER.slice(0, total - k);
    return CELLS.filter((_, i) => USABLE[i] && !f.includes(i)).length;
  };
  while (keep < total && usableKept(keep) < pairs) keep++;
  const folded = FOLD_ORDER.slice(0, total - keep).sort((a, b) => a - b);
  const sx = loa / lengthWith(keep);
  const sz = beam / SHIP_ASSET.beam;
  // Tinggi mengikuti lebar: penampang lambung aset tetap proporsional.
  const sy = sz;
  const depth = SHIP_ASSET.depth * sy;
  // DRAFT di master = sarat maksimum; kapal yang sedang bongkar-muat lebih
  // ringan. Dibatasi 30% dalam lambung supaya lambung berdiri di atas air.
  const d = Math.min(depth * 0.3, draft && draft > 0 ? draft : depth * 0.3);
  const cells = CELLS.map((c, i) => ({ c, i }))
    .filter(({ i }) => !folded.includes(i) && USABLE[i])
    .map(({ c, i }) => ({
      a: foldX(c.a, folded) * sx,
      b: foldX(c.b, folded) * sx,
      deck: CELL_DECK[i] * sy - d,
      half: CELL_HALF[i] * sz,
    }))
    .reverse();
  const narrowest = Math.min(...cells.map((c) => c.b - c.a));
  return {
    sx, sy, sz, depth, draft: d,
    deckBase: SHIP_ASSET.hatchTop * sy - d,
    folded,
    cells,
    boxScaleX: Math.min(1, (narrowest - 0.5) / LEN40),
  };
}

/**
 * Jumlah pasangan bay yang perlu sel: dari bay kontainer DEK yang benar-benar
 * ada (bukan seluruh profil bay), supaya sel tetap cukup lebar untuk 40ft.
 */
export function deckPairs(onboard: readonly { bay: number; tier: number }[]): number {
  const bays = onboard.filter((o) => o.tier >= 80).map((o) => o.bay);
  return Math.max(1, Math.ceil(Math.max(1, ...bays) / 4));
}

/** Sel untuk satu bay (pasangan k = sel ke-k dari haluan), atau null. */
export const bayCell = (fit: ShipFit, bay: number): WorldCell | null => fit.cells[Math.floor((bay - 1) / 4)] ?? null;

/**
 * X lokal pusat kontainer untuk satu bay: pasangan k (bay 4k+1..4k+4) mengisi
 * sel ke-k dari haluan. 40ft di tengah sel; 20ft ganjil depan/belakang di
 * kedua paruhnya. null bila pasangan itu melebihi jumlah sel.
 */
export function bayCenterX(fit: ShipFit, bay: number, size: 20 | 40): number | null {
  const k = Math.floor((bay - 1) / 4);
  const cell = fit.cells[k];
  if (!cell) return null;
  const mid = (cell.a + cell.b) / 2;
  if (size === 40) return mid;
  const q = Math.min(3.2, (cell.b - cell.a) / 4);
  const r = (bay - 1) % 4;
  return r === 0 ? mid + q : r === 2 ? mid - q : mid;
}
