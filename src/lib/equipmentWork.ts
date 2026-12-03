import oracledb from 'oracledb';
import { borrowConnection } from './depot';
import { siteType } from './site/config';
import {
  TERMINAL_EQUIPMENT_ACTIVITY_SQL,
  TERMINAL_EQUIPMENT_AREAS_SQL,
  TERMINAL_EQUIPMENT_PARTNERS_SQL,
  TERMINAL_EQUIPMENT_PLAN_SQL,
  TERMINAL_EQUIPMENT_QUEUE_SQL,
  TERMINAL_EQUIPMENT_RECENT_SQL,
  TERMINAL_EQUIPMENT_VESSELS_SQL,
} from './site/terminalSql';

/**
 * Detail kerja satu alat (RTG, RS, QC, TT, HT, ITV, …) — popup saat alat
 * diklik (papan nama lapangan atau crane STS di dermaga).
 *
 *   TERMINAL  rencana   = CORE_ASSIGNED_PLAN_CTR aktif (CC_CODE / RTG_CODE /
 *                         TRK_CODE), selesai = baris PRODUCTION_OPERATOR_NEW
 *                         alat yang sama untuk kontainer yang sama
 *             realisasi = PRODUCTION_OPERATOR_NEW per aktivitas
 *             penugasan = CORE_ASSIGNED_EQ (kapal), CORE_ASSIGNED_RTG_AREA
 *                         (blok), CORE_ASSIGNED_CC_HT (pasangan crane↔truk)
 *             antrian   = CORE_ASSIGNED_EQ_WQ (crane per bay)
 *   DEPO      tanpa tabel rencana/penugasan: hanya realisasi.
 *
 * Gerakan terakhir (30 baris) dibaca terpisah lewat readEquipmentMoves —
 * dimuat saat tab "Moves" dibuka, karena memindai tabel ±9 juta baris lagi.
 */
export type EquipmentRole = 'CC' | 'RTG' | 'TRK';

export type EquipmentPlanItem = {
  ctrNo: string;
  /** Kolom rencana yang menyebut alat ini. */
  role: EquipmentRole;
  /** PLAN_CODE (tahap yang dituju), mis. "55". */
  planCode: string | null;
  /** Arti PLAN_CODE dari MASTER_INTERN_STATUS, mis. "UNSTACK LOAD"; null bila tidak terdaftar. */
  planLabel: string | null;
  /** Arah kontainer di ITEM: DISC / LOAD / STAY / … */
  move: string | null;
  size: number | null;
  /** Posisi lapangan, mis. "4A-01-06-3". */
  yardPos: string | null;
  /** Posisi di kapal (V_BAY-V_ROW-V_TIER), mis. "06-02-84". */
  vesselPos: string | null;
  vesId: string | null;
  jobSeq: number | null;
  /** Waktu realisasi (ISO), null = belum dikerjakan. */
  doneAt: string | null;
};

export type EquipmentActivity = { activity: string; today: number; week: number; total: number; last: string | null };

export type EquipmentAssignment = {
  vessels: { vesId: string; name: string | null; type: string | null; atBerth: boolean }[];
  /** Area kerja di lapangan: blok + rentang slot. */
  areas: { block: string; from: string | null; to: string | null }[];
  /** Alat pasangannya (crane ↔ truk). */
  partners: string[];
};

export type EquipmentQueueItem = {
  vesId: string;
  /** Bay yang dikerjakan, mis. "05/06/07" (20ft, 40ft, sambungan). */
  bays: string;
  /** D = bongkar, L = muat, H = palka. */
  kind: string | null;
  /** O = on deck, U = under deck. */
  deck: string | null;
  count: number;
  done: number;
  left: number;
  seq: number | null;
};

export type EquipmentMove = {
  ctrNo: string | null;
  vesId: string | null;
  activity: string | null;
  status: string | null;
  statusLabel: string | null;
  operator: string | null;
  at: string | null;
};

export type EquipmentWork = {
  code: string;
  site: 'depot' | 'terminal';
  plan: { total: number; done: number; remaining: number; items: EquipmentPlanItem[] } | null;
  /** Ringkasan semua gerakan alat ini di PRODUCTION_OPERATOR_NEW. */
  moves: { today: number; week: number; total: number } | null;
  /** Gerakan per aktivitas (LOAD, DISC, UNST, …), terbanyak dulu. */
  activity: EquipmentActivity[];
  assignment: EquipmentAssignment | null;
  queue: EquipmentQueueItem[];
  /** Gerakan tercatat hari ini (depo). Null di terminal: lihat moves. */
  doneToday: number | null;
  /** Gerakan terakhir alat ini yang tercatat (ISO). */
  lastActivity: string | null;
};

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const nul = (v: unknown) => str(v) || null;
const int = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);

/** Kode alat: huruf/angka saja, maks 10 — dibandingkan sebagai bind, tetap dibatasi. */
export const cleanCode = (v: unknown) => {
  const s = String(v ?? '').trim().toUpperCase();
  return /^[A-Z0-9]{1,10}$/.test(s) ? s : null;
};

type Row = Record<string, unknown>;

const join = (parts: unknown[]) => (str(parts[0]) ? parts.map(str).filter(Boolean).join('-') : null);

/** Baris rencana → item panel. MURNI, supaya diuji. */
export function planItem(x: Row): EquipmentPlanItem {
  const role = str(x.ROLE);
  return {
    ctrNo: str(x.CTR_NO),
    role: role === 'CC' || role === 'RTG' ? role : 'TRK',
    planCode: nul(x.PLAN_CODE),
    planLabel: nul(x.PLAN_LABEL),
    move: nul(x.MV),
    size: x.CTR_SIZE === null || x.CTR_SIZE === undefined ? null : Number(x.CTR_SIZE),
    yardPos: join([x.Y_BLOCK, x.Y_SLOT, x.Y_ROW, x.Y_TIER]),
    vesselPos: join([x.V_BAY, x.V_ROW, x.V_TIER]),
    vesId: nul(x.VES_ID),
    jobSeq: x.JOB_SEQ === null || x.JOB_SEQ === undefined ? null : Number(x.JOB_SEQ),
    doneAt: iso(x.DONE_AT),
  };
}

/** Baris antrian kerja crane → item. MURNI. */
export function queueItem(x: Row): EquipmentQueueItem {
  return {
    vesId: str(x.VES_ID),
    bays: [x.BAY1, x.BAY2, x.JOINSLOT].map(str).filter(Boolean).join('/'),
    kind: nul(x.DISC_LOAD),
    deck: nul(x.DECK),
    count: int(x.COUNT_WQ),
    done: int(x.DONE_WQ),
    left: int(x.LEFT_WQ),
    seq: x.WORK_SEQ === null || x.WORK_SEQ === undefined ? null : Number(x.WORK_SEQ),
  };
}

/** Pasangan crane↔truk: kode lawannya saja, unik. MURNI. */
export function partnersOf(code: string, rows: Row[]): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    const cc = str(r.CC_CODE);
    const trk = str(r.TRK_CODE);
    if (cc === code && trk) out.add(trk);
    else if (trk === code && cc) out.add(cc);
  }
  return [...out].sort();
}

type Exec = (sql: string) => Promise<Row[]>;

/** Tabel penugasan bisa tidak ada di skema terminal lain: lewati tanpa menggagalkan popup. */
async function optional(exec: Exec, sql: string): Promise<Row[]> {
  try {
    return await exec(sql);
  } catch (e) {
    console.warn('[equipment] tabel penugasan tidak terbaca:', e instanceof Error ? e.message : e);
    return [];
  }
}

function activityOf(rows: Row[]): EquipmentActivity[] {
  return rows.map((r) => ({
    activity: str(r.ACTIVITY) || '—',
    today: int(r.TODAY),
    week: int(r.WEEK),
    total: int(r.TOTAL),
    last: iso(r.LAST_),
  }));
}

function summary(act: EquipmentActivity[]) {
  return {
    moves: {
      today: act.reduce((s, a) => s + a.today, 0),
      week: act.reduce((s, a) => s + a.week, 0),
      total: act.reduce((s, a) => s + a.total, 0),
    },
    last: act.reduce<string | null>((m, a) => (a.last && (!m || a.last > m) ? a.last : m), null),
  };
}

export async function readEquipmentWork(code: string): Promise<EquipmentWork> {
  const c = await borrowConnection();
  const exec: Exec = async (sql) =>
    (await c.execute<Row>(sql, sql.includes(':code') ? { code } : {}, { outFormat: oracledb.OUT_FORMAT_OBJECT })).rows ?? [];
  try {
    if (siteType() === 'terminal') {
      const items = (await exec(TERMINAL_EQUIPMENT_PLAN_SQL)).map(planItem);
      const done = items.filter((i) => i.doneAt).length;
      const activity = activityOf(await exec(TERMINAL_EQUIPMENT_ACTIVITY_SQL));
      const vessels = await optional(exec, TERMINAL_EQUIPMENT_VESSELS_SQL);
      const areas = await optional(exec, TERMINAL_EQUIPMENT_AREAS_SQL);
      const partners = await optional(exec, TERMINAL_EQUIPMENT_PARTNERS_SQL);
      const queue = (await optional(exec, TERMINAL_EQUIPMENT_QUEUE_SQL)).map(queueItem);
      const s = summary(activity);
      return {
        code,
        site: 'terminal',
        plan: { total: items.length, done, remaining: items.length - done, items },
        moves: s.moves,
        activity,
        assignment: {
          vessels: vessels.map((v) => ({ vesId: str(v.VES_ID), name: nul(v.VES_NAME), type: nul(v.TYPE_ALAT), atBerth: int(v.AT_BERTH) === 1 })),
          areas: areas.map((a) => ({ block: str(a.YARD_BLOCK), from: nul(a.SLOT_FROM), to: nul(a.SLOT_TO) })),
          partners: partnersOf(code, partners),
        },
        queue,
        doneToday: null,
        lastActivity: s.last,
      };
    }
    const activity = activityOf(
      await exec(
        `SELECT TRIM(activity) AS activity,
                SUM(CASE WHEN update_time >= TRUNC(SYSDATE) THEN 1 ELSE 0 END) AS today,
                SUM(CASE WHEN update_time >= TRUNC(SYSDATE) - 6 THEN 1 ELSE 0 END) AS week,
                COUNT(*) AS total, MAX(update_time) AS last_
           FROM production_operator_new
          WHERE TRIM(kode_alat) = :code
          GROUP BY TRIM(activity)
          ORDER BY COUNT(*) DESC`,
      ),
    );
    const s = summary(activity);
    return {
      code,
      site: 'depot',
      plan: null,
      moves: s.moves,
      activity,
      assignment: null,
      queue: [],
      doneToday: s.moves.today,
      lastActivity: s.last,
    };
  } finally {
    await c.close();
  }
}

/** 30 gerakan terakhir alat ini (tab "Moves"). */
export async function readEquipmentMoves(code: string): Promise<EquipmentMove[]> {
  const c = await borrowConnection();
  try {
    const sql =
      siteType() === 'terminal'
        ? TERMINAL_EQUIPMENT_RECENT_SQL
        : `SELECT TRIM(p.ves_id) AS ves_id, TRIM(p.activity) AS activity, TRIM(p.ctr_intern_status) AS st,
                  TRIM(p.operator) AS operator, p.update_time AS at_, NULL AS ctr_no, NULL AS st_label
             FROM production_operator_new p
            WHERE TRIM(p.kode_alat) = :code
            ORDER BY p.update_time DESC
            FETCH FIRST 30 ROWS ONLY`;
    const r = await c.execute<Row>(sql, { code }, { outFormat: oracledb.OUT_FORMAT_OBJECT });
    return (r.rows ?? []).map((x) => ({
      ctrNo: nul(x.CTR_NO),
      vesId: nul(x.VES_ID),
      activity: nul(x.ACTIVITY),
      status: nul(x.ST),
      statusLabel: nul(x.ST_LABEL),
      operator: nul(x.OPERATOR),
      at: iso(x.AT_),
    }));
  } finally {
    await c.close();
  }
}

/** Area kerja alat lapangan yang aktif, untuk semua alat (penamaan alat di 3D). */
export type EquipmentArea = { code: string; block: string; from: number | null; to: number | null };

/**
 * Semua penugasan alat lapangan yang aktif: CORE_ASSIGNED_RTG_AREA
 * (A_O_CODE, YARD_BLOCK, YARD_SLOT–YARD_SLOT1, ACTIVE_YN = 'Y'). Dipakai untuk
 * memberi kode DB (RTG22, RS01, …) ke alat yang berdiri di blok itu.
 * Depo / tabel tidak ada → kosong.
 */
export async function readEquipmentAreas(): Promise<EquipmentArea[]> {
  if (siteType() !== 'terminal') return [];
  const c = await borrowConnection();
  try {
    const r = await c.execute<Row>(
      `SELECT TRIM(a_o_code) AS code, TRIM(yard_block) AS yard_block, TRIM(yard_slot) AS slot_from, TRIM(yard_slot1) AS slot_to
         FROM core_assigned_rtg_area
        WHERE active_yn = 'Y' AND TRIM(a_o_code) IS NOT NULL
        ORDER BY yard_block, a_o_code`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    const n = (v: unknown) => (str(v) && Number.isFinite(Number(v)) ? Number(v) : null);
    return (r.rows ?? []).map((x) => ({ code: str(x.CODE), block: str(x.YARD_BLOCK), from: n(x.SLOT_FROM), to: n(x.SLOT_TO) }));
  } catch (e) {
    console.warn('[equipment] CORE_ASSIGNED_RTG_AREA tidak terbaca:', e instanceof Error ? e.message : e);
    return [];
  } finally {
    await c.close();
  }
}
