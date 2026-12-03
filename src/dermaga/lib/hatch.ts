import type { ShipFit } from './shipFit';
import type { HatchRecord, OnboardBox, Vessel } from './types';
import { ROW_PITCH } from './layout';

/**
 * Palka kapal — fungsi murni (diuji).
 *
 * Satu palka = satu pasangan bay (01/02/03 → pasangan 0, 05/06/07 → 1, …) =
 * satu sel ruang muat aset. Palka terbuka bila:
 *   - OTOMATIS: peristiwa terakhir palka itu di HATCH_MOVES adalah OPEN, atau
 *   - MANUAL: diklik pengguna (boleh beberapa sekaligus; membuka palka lain
 *     tidak menutup yang sudah terbuka).
 * Tapi TIDAK bila dek pasangan itu masih ada kontainer: di kapal sungguhan
 * muatan dek dibongkar dulu, baru tutup palka diangkat.
 */
export const pairOf = (bay: number) => Math.floor((bay - 1) / 4);
export const pairLabel = (pair: number) => String(pair * 4 + 2).padStart(2, '0');

export type HatchState = {
  pair: number;
  /** Catatan HATCH_MOVES yang membuatnya terbuka (null = dibuka manual saja). */
  record: HatchRecord | null;
  manual: boolean;
};

export type HatchPlan = {
  open: HatchState[];
  /** Diminta terbuka (crane/manual) tapi dek masih berisi; jumlah kontainer dek. */
  blocked: (HatchState & { deckCount: number })[];
};

export function deckCountInPair(onboard: readonly OnboardBox[], pair: number): number {
  return onboard.filter((o) => o.tier >= 80 && pairOf(o.bay) === pair).length;
}

export function hatchPlan(
  v: Pick<Vessel, 'onboard' | 'hatches'>,
  cells: number,
  manualPairs: readonly number[],
): HatchPlan {
  const want = new Map<number, HatchState>();
  // Satu palka bisa tercatat di beberapa nomor bay (mis. 01 dan 02): yang
  // menentukan adalah peristiwa TERBARU di antara semuanya.
  const latest = new Map<number, HatchRecord>();
  for (const r of v.hatches) {
    const pair = pairOf(r.bay);
    if (pair < 0 || pair >= cells) continue;
    const prev = latest.get(pair);
    if (!prev || (r.at ?? '') >= (prev.at ?? '')) latest.set(pair, r);
  }
  for (const [pair, r] of latest) if (r.state === 'OPEN') want.set(pair, { pair, record: r, manual: false });
  for (const pair of manualPairs) {
    if (pair < 0 || pair >= cells) continue;
    const h = want.get(pair) ?? { pair, record: null, manual: false };
    h.manual = true;
    want.set(pair, h);
  }
  const open: HatchState[] = [];
  const blocked: HatchPlan['blocked'] = [];
  for (const h of [...want.values()].sort((a, b) => a.pair - b.pair)) {
    const deckCount = deckCountInPair(v.onboard, h.pair);
    if (deckCount > 0) blocked.push({ ...h, deckCount });
    else open.push(h);
  }
  return { open, blocked };
}

/** Lantai palka (dasar ganda) dalam satuan aset ternormal, di atas lunas. */
export const HOLD_FLOOR = 1.2;
const H_STD = 2.59;
const H_HC = 2.9;
const GAP = 0.01;

export type HoldBox = { box: OnboardBox; x: number; y: number; z: number; len: number; h: number };

const rowZ = (row: number, hasCenter: boolean) => {
  if (row === 0) return 0;
  const k = Math.ceil(row / 2);
  const off = hasCenter ? k * ROW_PITCH : (k - 0.5) * ROW_PITCH;
  return row % 2 === 1 ? off : -off;
};

/**
 * Kontainer palka satu pasangan bay di posisi bay-row-tier aslinya (lokal
 * kapal, y relatif muka air). Tier palka 02, 04, … ditumpuk menurut tinggi
 * sebenarnya per kolom (row), dari lantai palka.
 */
export function holdBoxes(
  v: Pick<Vessel, 'onboard' | 'bays'>,
  fit: Pick<ShipFit, 'sy' | 'draft' | 'boxScaleX'> & { cells: { a: number; b: number; half: number }[] },
  pair: number,
  bayX: (bay: number, size: 20 | 40) => number | null,
): HoldBox[] {
  const cell = fit.cells[pair];
  if (!cell) return [];
  const list = v.onboard.filter((o) => o.tier < 80 && pairOf(o.bay) === pair);
  const prof = v.bays.find((b) => pairOf(b.bay) === pair);
  const hasCenter = prof ? prof.rowsHold % 2 === 1 : list.some((o) => o.row === 0);
  const floor = HOLD_FLOOR * fit.sy - fit.draft;
  const level = (o: OnboardBox) => Math.max(0, Math.round((o.tier - 2) / 2));
  const heights = new Map<number, number[]>();
  for (const o of list) {
    const hs = heights.get(o.row) ?? [];
    hs[level(o)] = Math.max(hs[level(o)] ?? 0, o.high ? H_HC : H_STD);
    heights.set(o.row, hs);
  }
  const out: HoldBox[] = [];
  for (const o of list) {
    const x = bayX(o.bay, o.size);
    if (x === null) continue;
    const z = rowZ(o.row, hasCenter);
    if (Math.abs(z) + 1.22 > cell.half - 1.1) continue; // di luar mulut palka
    const hs = heights.get(o.row) ?? [];
    let base = 0;
    for (let l = 0; l < level(o); l++) base += (hs[l] ?? H_STD) + GAP;
    const h = o.high ? H_HC : H_STD;
    out.push({ box: o, x, y: floor + base + h / 2, z, len: (o.size === 40 ? 12.19 : 6.06) * fit.boxScaleX, h });
  }
  return out;
}
