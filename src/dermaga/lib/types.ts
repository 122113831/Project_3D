/**
 * Data dermaga (berth) — modul terpisah dari depo & terminal.
 *
 * Kode dermaga hanya ada di src/dermaga/ (+ route /api/dermaga). Ia boleh
 * memakai pustaka bersama (koneksi database, livery, store lapangan secara
 * baca-saja); kode depo/terminal TIDAK mengimpor apa pun dari sini.
 */

import type { YardContainer } from '@/lib/types';

/** Satu dermaga (BERTH): rentang meter di sepanjang garis tambat. */
export type Berth = { no: string; from: number; to: number };

/** Crane STS (BERTH_CRANE_WA): kode dan jangkauan kerjanya di sepanjang dermaga. */
export type QuayCrane = { code: string; from: number; to: number };

/** Satu kontainer di atas kapal, posisi bay plan ISO (bay–row–tier). */
export type OnboardBox = {
  no: string;
  bay: number;
  row: number;
  tier: number;
  size: 20 | 40;
  /**
   * ITEM.DISC_LOAD_TRANS_SHIFT: DISC = bongkaran (status 01), LOAD = muatan
   * (status 56), STAY = tetap di kapal (status 01 ON VESSEL, tidak dibongkar di sini).
   */
  move: 'DISC' | 'LOAD' | 'STAY';
  line: string;
  status: 'full' | 'empty' | 'reefer' | 'dangerous' | 'damaged';
  type: 'gp' | 'tank';
  /** High cube (9'6"): lebih tinggi 30 cm. */
  high: boolean;
  /**
   * Data kontainer dalam bentuk kontainer lapangan, untuk panel detail yang
   * sama dengan di lapangan. Posisinya = lokasi LAPANGAN dari ITEM.YARD_*
   * (blok '—' bila belum/tidak ada).
   */
  ctr: YardContainer;
};

/** Profil satu bay kapal (PROFILE_BAY). */
export type BayProfile = {
  bay: number;
  /** Jumlah row di atas dek / di palka. */
  rowsDeck: number;
  rowsHold: number;
  /** Jumlah tier di atas dek / di palka. */
  tiersDeck: number;
  tiersHold: number;
};

export type Vessel = {
  id: string;
  code: string;
  name: string;
  voyIn: string;
  voyOut: string;
  berth: string;
  /** Rentang tambat (meter dermaga). */
  from: number;
  to: number;
  /** Panjang keseluruhan (m) dan lebar (m; diperkirakan bila tidak ada di master). */
  loa: number;
  beam: number;
  beamEstimated: boolean;
  draft: number | null;
  /** Sisi kapal yang merapat ke dermaga: S = kanan (starboard), P = kiri (port). */
  side: 'S' | 'P';
  berthedAt: string | null;
  etd: string | null;
  agent: string | null;
  /** Data master kapal & voyage (VESSEL_VOYAGE) untuk dashboard kapal. */
  master: VesselMaster;
  bays: BayProfile[];
  /** Kontainer di atas kapal (ITEM status 56/01) yang punya posisi bay-row-tier. */
  onboard: OnboardBox[];
  /** Kontainer di atas kapal tanpa posisi bay-row-tier (tidak bisa digambar). */
  onboardNoPos: number;
  /**
   * Status palka terakhir per bay dari HATCH_MOVES (peristiwa OPEN/CLOSE
   * terbaru menurut MOVE_TS). Palka berstatus OPEN dibuka otomatis.
   */
  hatches: HatchRecord[];
  /** Pekerjaan crane yang BELUM selesai (rencana aktif tanpa realisasi) — bahan siklus truk. */
  jobs: CraneJob[];
  /**
   * Crane yang ditugaskan ke kapal ini (CORE_ASSIGNED_EQ, TYPE_ALAT = CC).
   * Tidak ada (undefined) bila tabelnya tidak terbaca: penempatan crane
   * kembali ke cara lama (tumpang tindih jangkauan kerja).
   */
  cranes?: string[];
  /** Rencana & realisasi di pelabuhan ini (ITEM_ACTIVE). */
  discharge: { planned: number; done: number };
  load: { planned: number; done: number };
};

/**
 * Status terakhir satu palka (HATCH_MOVES). place = LAND_SHIP_CRANE: 'L' tutup
 * diletakkan di darat (dermaga), 'S' di atas kapal; null bila kosong.
 */
export type HatchRecord = {
  bay: number;
  state: 'OPEN' | 'CLOSE';
  place: 'L' | 'S' | null;
  crane: string | null;
  at: string | null;
  panels: number | null;
};

/** Kolom VESSEL_VOYAGE yang ditampilkan di dashboard kapal. Tanggal = ISO, null bila kosong. */
export type VesselMaster = {
  liner: string | null;
  service: string | null;
  flag: string | null;
  status: string | null;
  shipType: string | null;
  feederDirect: 'Feeder' | 'Direct' | null;
  oceanInter: 'Ocean' | 'Inter-island' | null;
  lastPort: string | null;
  nextPort: string | null;
  originPort: string | null;
  destPort: string | null;
  eta: string | null;
  arrival: string | null;
  estBerthing: string | null;
  estStartWork: string | null;
  actStartWork: string | null;
  estEndWork: string | null;
  closingCargo: string | null;
  closingDoc: string | null;
  closingReefer: string | null;
  closingEmpty: string | null;
  openStack: string | null;
  exportBooking: number | null;
  exportCounter: number | null;
  importBooking: number | null;
  importCounter: number | null;
};

/**
 * Satu pekerjaan crane yang belum selesai: rencana aktif CORE_ASSIGNED_PLAN_CTR
 * yang belum punya baris PRODUCTION_OPERATOR_NEW oleh crane itu, digabung
 * dengan ITEM (bongkar/muat, blok & slot lapangan bila ada).
 */
export type CraneJob = {
  cc: string;
  no: string;
  /** ITEM.BAY_SLOT / BAY_ROW / BAY_TIER (posisi di kapal); null bila kosong. */
  bay: number | null;
  row: number | null;
  tier: number | null;
  move: 'DISC' | 'LOAD';
  block: string | null;
  slot: number | null;
  size: 20 | 40;
  line: string;
};

export type DermagaData = {
  enabled: boolean;
  /** 'db' = dari tabel terminal; 'none' = tabel tidak tersedia (mis. depo). */
  source: 'db' | 'none';
  berths: Berth[];
  cranes: QuayCrane[];
  vessels: Vessel[];
  /** Pesan bila tabel dermaga tidak terbaca (dermaga tetap digambar tanpa kapal). */
  note?: string;
};

/** Rencana vs realisasi crane STS (CORE_ASSIGNED_PLAN_CTR.CC_CODE). */
export type CraneWork = {
  code: string;
  total: number;
  done: number;
  items: { ctrNo: string; vesId: string | null; bay: string | null; doneAt: string | null; planCode: string | null }[];
};
