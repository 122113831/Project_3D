import { placeholderContainer } from '@/lib/replayGuess';
import { normCode, type VesselMove } from '@/lib/tosMessage';
import type { YardContainer } from '@/lib/types';
import { rowZ } from './layout';
import { bayCell, bayCenterX, type ShipFit } from './shipFit';
import type { DermagaData, OnboardBox, Vessel } from './types';

/**
 * Angkatan STS dari pesan TOS (discharge / load / shiftingVessel) — MURNI.
 *
 *  - shipSlotLocal: titik kontainer di kapal (lokal kapal), aturan tumpukan
 *    yang SAMA dengan kontainer dek yang digambar (deckBaseFn).
 *  - stsPlan / sampleSts: urutan gerak crane — gantry di rel, troli di boom,
 *    spreader naik-turun — dan saat kontainer diangkat (`pick`) / diletakkan
 *    (`drop`).
 *  - applyLive: isi kapal ditambah/dikurangi sesuai angkatan yang sudah
 *    terjadi, sampai data database menyusul.
 */

/** Ukuran kontainer ISO (m). */
export const H_STD = 2.59;
export const H_HC = 2.9;
/** Sambungan twistlock antar tier: rapat tanpa z-fighting. */
const GAP = 0.01;

export const hasCenterRow = (v: Pick<Vessel, 'bays' | 'onboard'>) =>
  v.bays.some((b) => b.rowsDeck % 2 === 1) || v.onboard.some((o) => o.row === 0);

/**
 * Alas (relatif dek sel) tiap posisi dek: jumlah tinggi SEBENARNYA tier di
 * bawahnya dalam kolom yang sama (pasangan bay × row); tier kosong di tengah
 * kolom dihitung setinggi kontainer standar. Dipakai Vessel (kontainer yang
 * digambar) dan crane (titik ambil/letak) — satu aturan.
 */
export function deckBaseFn(onboard: readonly Pick<OnboardBox, 'bay' | 'row' | 'tier' | 'high'>[]) {
  const column = (o: { bay: number; row: number }) => `${Math.floor((o.bay - 1) / 4)}:${o.row}`;
  const level = (o: { tier: number }) => Math.max(0, Math.round((o.tier - 82) / 2));
  const heights = new Map<string, number[]>();
  for (const o of onboard) {
    if (o.tier < 80) continue;
    const hs = heights.get(column(o)) ?? [];
    const l = level(o);
    hs[l] = Math.max(hs[l] ?? 0, o.high ? H_HC : H_STD);
    heights.set(column(o), hs);
  }
  return (o: { bay: number; row: number; tier: number }) => {
    const hs = heights.get(column(o)) ?? [];
    let y = 0;
    for (let l = 0; l < level(o); l++) y += (hs[l] ?? H_STD) + GAP;
    return y;
  };
}

/**
 * Titik satu posisi kapal (lokal kapal, y relatif muka air): pusat x/z dan
 * PUNCAK kontainer (tempat spreader menempel). Palka (tier < 80): spreader
 * turun ke mulut palka. null = bay di luar sel kapal.
 */
export function shipSlotLocal(
  v: Pick<Vessel, 'bays' | 'onboard'>,
  fit: ShipFit,
  pos: { bay: number; row: number; tier: number },
  size: 20 | 40,
  high: boolean,
): { x: number; z: number; top: number } | null {
  const x = bayCenterX(fit, pos.bay, size);
  const cell = bayCell(fit, pos.bay);
  if (x === null || !cell) return null;
  const z = rowZ(pos.row, hasCenterRow(v));
  if (pos.tier < 80) return { x, z, top: cell.deck - 1 };
  const base = deckBaseFn(v.onboard)(pos);
  return { x, z, top: cell.deck + base + (high ? H_HC : H_STD) };
}

// --- pesan → crane, kapal, kontainer -----------------------------------------

export type StsResolved = { crane: string; vessel: Vessel; ctr: YardContainer; size: 20 | 40; high: boolean };

/**
 * Siapa yang mengerjakan satu pesan kapal:
 *  - kapal: yang membawa kontainer itu (ITEM), selain itu yang VES_ID/kodenya sama;
 *  - crane: `ccCode` bila crane itu ada di dermaga; selain itu crane pertama
 *    yang ditugaskan ke kapal, atau yang paling dekat ke tengah kapal;
 *  - kontainer: data dari kapal, dari lapangan yang baru melepasnya (recall),
 *    atau pengganti minimum.
 * String = alasan pesan tidak bisa digambar.
 */
export function resolveSts(
  m: VesselMove,
  data: Pick<DermagaData, 'cranes' | 'vessels'>,
  recall: (no: string) => YardContainer | null,
): StsResolved | string {
  if (!m.ship) return `${m.act} ${m.ctrNo}: no vessel bay/row/tier in the message`;
  if (m.act === 'shiftingVessel' && !m.shipFrom) return `${m.act} ${m.ctrNo}: no previous bay/row/tier`;
  const vessel =
    data.vessels.find((v) => v.onboard.some((o) => o.no === m.ctrNo)) ??
    data.vessels.find((v) => m.vesId !== null && (v.id === m.vesId || v.code === m.vesId));
  if (!vessel) return `${m.act} ${m.ctrNo}: vessel ${m.vesId ?? '?'} is not at berth`;
  const codes = data.cranes.map((c) => c.code);
  const byCode = m.crane ? codes.find((c) => normCode(c) === m.crane) : undefined;
  const mid = (vessel.from + vessel.to) / 2;
  const nearest = [...data.cranes].sort((a, b) => Math.abs((a.from + a.to) / 2 - mid) - Math.abs((b.from + b.to) / 2 - mid))[0]?.code;
  const crane = byCode ?? vessel.cranes?.find((c) => codes.includes(c)) ?? nearest;
  if (!crane) return `${m.act} ${m.ctrNo}: no STS crane at the quay`;
  const box = vessel.onboard.find((o) => o.no === m.ctrNo);
  const ctr = box?.ctr ?? recall(m.ctrNo) ?? { ...placeholderContainer(m.ctrNo, '—', { bay: 0, row: 0, tier: 1 }), vessel: vessel.name };
  const size: 20 | 40 = box?.size ?? (ctr.size === 40 ? 40 : 20);
  const high = box?.high ?? (/^(HC|HQ)$/.test(ctr.typeCode) || ctr.isoCode.startsWith('45') || ctr.isoCode.startsWith('L5'));
  return { crane, vessel, ctr, size, high };
}

// --- gerak crane -------------------------------------------------------------

/** Pose crane: gantry (X dunia), troli (Z lokal crane), spreader (Y), membawa kontainer? */
export type StsPose = { gx: number; tz: number; sy: number; carry: boolean };
export type StsPoint = { gx: number; tz: number; sy: number };
export type StsEvent = 'pick' | 'drop';
export type StsSeg = { dur: number; to: Partial<StsPoint>; carry: boolean; event?: StsEvent };

/** Kecepatan tampilan (m/dtk): gantry di rel, troli di boom, hoist. */
const GANTRY = 1.5;
const TROLLEY = 3;
const HOIST = 2.5;
const MIN_SEG = 1.5;

/**
 * Urutan gerak satu angkatan. `geo.high` = tinggi spreader saat berjalan,
 * `truckZ/truckY` = titik letak di lajur truk dermaga. `speed` > 1
 * mempercepat (antrean panjang).
 */
export function stsPlan(
  act: 'discharge' | 'load' | 'shiftingVessel',
  start: StsPose,
  geo: { high: number; truckZ: number; truckY: number },
  ship: StsPoint,
  shipFrom?: StsPoint,
  speed = 1,
): StsSeg[] {
  const segs: StsSeg[] = [];
  let at: StsPoint = { gx: start.gx, tz: start.tz, sy: start.sy };
  const go = (to: Partial<StsPoint>, carry: boolean, event?: StsEvent) => {
    const next = { ...at, ...to };
    const dur = Math.max(
      MIN_SEG,
      Math.abs(next.gx - at.gx) / GANTRY,
      Math.abs(next.tz - at.tz) / TROLLEY,
      Math.abs(next.sy - at.sy) / HOIST,
    );
    segs.push({ dur: dur / Math.max(1, speed), to, carry, ...(event ? { event } : {}) });
    at = next;
  };
  const truck = { tz: geo.truckZ };
  if (act === 'discharge') {
    go({ gx: ship.gx, tz: ship.tz, sy: geo.high }, false);
    go({ sy: ship.sy }, false, 'pick');
    go({ sy: geo.high }, true);
    go(truck, true);
    go({ sy: geo.truckY }, true, 'drop');
    go({ sy: geo.high }, false);
  } else if (act === 'load') {
    go({ gx: ship.gx, ...truck, sy: geo.high }, false);
    go({ sy: geo.truckY }, false, 'pick');
    go({ sy: geo.high }, true);
    go({ tz: ship.tz }, true);
    go({ sy: ship.sy }, true, 'drop');
    go({ sy: geo.high }, false);
  } else {
    const from = shipFrom ?? ship;
    go({ gx: from.gx, tz: from.tz, sy: geo.high }, false);
    go({ sy: from.sy }, false, 'pick');
    go({ sy: geo.high }, true);
    go({ gx: ship.gx, tz: ship.tz }, true);
    go({ sy: ship.sy }, true, 'drop');
    go({ sy: geo.high }, false);
  }
  return segs;
}

const ease = (x: number) => x * x * (3 - 2 * x);

/**
 * Pose pada detik `t` sejak mulai, kejadian yang sudah lewat (urut), dan
 * apakah rencana sudah selesai.
 */
export function sampleSts(start: StsPose, segs: readonly StsSeg[], t: number): { pose: StsPose; fired: StsEvent[]; done: boolean } {
  let from: StsPoint = { gx: start.gx, tz: start.tz, sy: start.sy };
  let clock = 0;
  const fired: StsEvent[] = [];
  for (const s of segs) {
    const to = { ...from, ...s.to };
    if (t < clock + s.dur) {
      const k = ease(Math.max(0, (t - clock) / s.dur));
      return {
        pose: {
          gx: from.gx + (to.gx - from.gx) * k,
          tz: from.tz + (to.tz - from.tz) * k,
          sy: from.sy + (to.sy - from.sy) * k,
          carry: s.carry,
        },
        fired,
        done: false,
      };
    }
    if (s.event) fired.push(s.event);
    clock += s.dur;
    from = to;
  }
  return { pose: { ...from, carry: false }, fired, done: true };
}

// --- isi kapal ---------------------------------------------------------------

/** Kunci satu kontainer DI satu posisi kapal: "NO@bay/row/tier". */
export const slotKey = (o: { no: string; bay: number; row: number; tier: number }) => `${o.no}@${o.bay}/${o.row}/${o.tier}`;

/**
 * Kapal dengan angkatan langsung yang sudah terjadi: `gone` = kontainer yang
 * sudah diangkat dari posisi itu (slotKey; discharge / asal shiftingVessel), `added` =
 * kontainer yang sudah diletakkan (load / tujuan shiftingVessel). Objek yang
 * sama dikembalikan bila tidak ada yang berubah — geometri kapal tidak
 * dibangun ulang tanpa perlu.
 */
export function applyLive(v: Vessel, gone: ReadonlySet<string>, added: readonly OnboardBox[]): Vessel {
  const keep = v.onboard.filter((o) => !gone.has(slotKey(o)));
  const have = new Set(keep.map((o) => o.no));
  // `gone` hanya menyaring baris DATABASE di posisi lamanya: shiftingVessel
  // memindah nomor yang sama — posisi barunya ada di `added`.
  const extra = added.filter((o) => !have.has(o.no));
  if (keep.length === v.onboard.length && extra.length === 0) return v;
  return { ...v, onboard: [...keep, ...extra] };
}
