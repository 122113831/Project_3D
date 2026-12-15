import type { YardPosition } from './liveEvents';

/**
 * Pesan TOS dari MQTT (`/ctos` terminal) — MURNI supaya diuji, dipakai server
 * (hub) dan peramban dengan bentuk yang sama.
 *
 * Bentuk pesannya mengikuti TOS (acuan: proyek tos-3d, tos-message-parser.js):
 *
 *   { statusCode: "00", act: "discharge", message: "Success",
 *     data1: { itemNo, itemKey, vesId, vBay, vRow, vTier,
 *              yBlock, ySlot, yRow, yTier, prevYBlock, …, prevVBay, …,
 *              ccCode, rtgCode, trkCode, tallyId } }
 *
 * Nilainya dari kolom CHAR, jadi berspasi ("A1   ", "05 ") → selalu di-trim.
 * Yang diurai di sini hanya yang digambar aplikasi ini:
 *   - status alat   login, logout, startStandby, stopStandby
 *   - operasi kapal discharge, load, shiftingVessel   (STS)
 *   - lapangan      stackDisc, unstackLoad, shifting  (RTG)
 * Kejadian gate tetap lewat normalizeEvent (liveEvents.ts). Pesan lain → null.
 */

export type EquipmentState = 'active' | 'standby' | 'logout';
export type EquipmentKind = 'rtg' | 'truck' | 'crane';

/** Status satu alat sesudah pesan login/logout/standby. */
export type EquipmentStatus = {
  code: string;
  kind: EquipmentKind;
  state: EquipmentState;
  /** tallyId operator (kosong saat logout). */
  operator: string | null;
  act: string;
  at: string;
};

/** Posisi di kapal, bay plan ISO: bay, row, tier (tier ≥ 80 = di atas dek). */
export type ShipPosition = { bay: number; row: number; tier: number };

export type VesselAct = 'discharge' | 'load' | 'shiftingVessel';

/** Satu angkatan STS. */
export type VesselMove = {
  act: VesselAct;
  ctrNo: string;
  itemKey: number | null;
  vesId: string | null;
  /** Kode STS (ccCode). */
  crane: string | null;
  /** Posisi di kapal: asal (discharge) atau tujuan (load, shiftingVessel). */
  ship: ShipPosition | null;
  /** shiftingVessel: posisi asal di kapal. */
  shipFrom: ShipPosition | null;
  /** Slot lapangan: tujuan (discharge) atau asal (load). */
  yard: YardPosition | null;
  at: string;
};

export type YardAct = 'stackDisc' | 'unstackLoad' | 'shifting';

export type YardMove = {
  act: YardAct;
  ctrNo: string;
  from: YardPosition | null;
  to: YardPosition | null;
  /** Kode RTG / alat lapangan. */
  equipment: string | null;
  at: string;
};

export type TosMessage =
  | { type: 'equipment'; e: EquipmentStatus }
  | { type: 'vessel'; m: VesselMove }
  | { type: 'yard'; m: YardMove };

const STATUS: Record<string, EquipmentState> = {
  login: 'active',
  stopStandby: 'active',
  startStandby: 'standby',
  logout: 'logout',
};

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());

/** Kode alat: huruf besar tanpa spasi ("rtg 21 " → "RTG21"). */
export const normCode = (v: unknown) => str(v).replace(/\s+/g, '').toUpperCase();

const int = (v: unknown): number | null => {
  const s = str(v);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

function yardPos(d: Record<string, unknown>, prefix: 'y' | 'prevY'): YardPosition | null {
  const block = str(d[`${prefix}Block`]).toUpperCase();
  const slot = int(d[`${prefix}Slot`]);
  const row = int(d[`${prefix}Row`]);
  const tier = int(d[`${prefix}Tier`]);
  return block && slot !== null && row !== null && tier !== null ? { block, slot, row, tier } : null;
}

function shipPos(d: Record<string, unknown>, prefix: 'v' | 'prevV'): ShipPosition | null {
  const bay = int(d[`${prefix}Bay`]);
  const row = int(d[`${prefix}Row`]);
  const tier = int(d[`${prefix}Tier`]);
  return bay !== null && row !== null && tier !== null ? { bay, row, tier } : null;
}

/** `at` = waktu terima (ISO); pesan TOS tidak membawa waktu kejadian. */
export function parseTos(raw: unknown, at: string = new Date().toISOString()): TosMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const act = str(o.act);
  if (!act) return null;
  // Konfirmasi yang gagal di TOS tidak terjadi di lapangan.
  const code = str(o.statusCode);
  if (code && code !== '00') return null;
  const d = ((o.data1 ?? o.data) && typeof (o.data1 ?? o.data) === 'object' ? (o.data1 ?? o.data) : {}) as Record<string, unknown>;

  const state = STATUS[act];
  if (state) {
    const rtg = normCode(d.rtgCode);
    const trk = normCode(d.trkCode);
    const cc = normCode(d.ccCode);
    const eq = rtg || trk || cc;
    if (!eq) return null;
    return {
      type: 'equipment',
      e: {
        code: eq,
        kind: rtg ? 'rtg' : trk ? 'truck' : 'crane',
        state,
        operator: state === 'logout' ? null : str(d.tallyId ?? d.operatorId) || null,
        act,
        at,
      },
    };
  }

  const ctrNo = str(d.itemNo).toUpperCase();
  if (!ctrNo) return null;

  if (act === 'discharge' || act === 'load' || act === 'shiftingVessel') {
    return {
      type: 'vessel',
      m: {
        act,
        ctrNo,
        itemKey: int(d.itemKey),
        vesId: str(d.vesId) || null,
        crane: normCode(d.ccCode) || null,
        ship: shipPos(d, 'v'),
        shipFrom: act === 'shiftingVessel' ? shipPos(d, 'prevV') : null,
        yard: act === 'discharge' ? yardPos(d, 'y') : act === 'load' ? yardPos(d, 'prevY') : null,
        at,
      },
    };
  }

  if (act === 'stackDisc' || act === 'unstackLoad' || act === 'shifting') {
    return {
      type: 'yard',
      m: {
        act,
        ctrNo,
        from: act === 'stackDisc' ? null : yardPos(d, 'prevY'),
        to: act === 'unstackLoad' ? null : yardPos(d, 'y'),
        equipment: normCode(d.rtgCode) || null,
        at,
      },
    };
  }
  return null;
}
