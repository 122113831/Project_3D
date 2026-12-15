import { create } from 'zustand';
import { rememberContainer } from '@/lib/liveBus';
import type { VesselMove } from '@/lib/tosMessage';
import type { YardContainer } from '@/lib/types';
import { slotKey } from '../lib/stsMove';
import type { DermagaData, OnboardBox } from '../lib/types';

/** Satu angkatan STS dari pesan TOS, sudah dipetakan ke crane & kapal. */
export type StsJob = {
  id: string;
  crane: string;
  vesselId: string;
  move: VesselMove;
  ctr: YardContainer;
  size: 20 | 40;
  high: boolean;
};

type StsLiveState = {
  /** Antrean per kode crane; elemen pertama = yang sedang dikerjakan. */
  queue: Record<string, StsJob[]>;
  /** Kontainer yang sudah diangkat dari posisi kapalnya (slotKey; menyaring baris database). */
  gone: string[];
  /** Kontainer yang sudah diletakkan di kapal, per id kapal. */
  added: Record<string, OnboardBox[]>;
  /** Pesan terakhir yang tidak bisa dipetakan (untuk HUD / diagnosa). */
  note: string | null;
  enqueue: (job: StsJob) => void;
  /** Kontainer terangkat dari asalnya (kapal / lajur truk). */
  picked: (job: StsJob) => void;
  /** Kontainer diletakkan di tujuannya (lajur truk / kapal). */
  dropped: (job: StsJob) => void;
  finish: (crane: string, id: string) => void;
  /** Data database terbaru: buang catatan yang sudah tercermin di sana. */
  prune: (data: DermagaData) => void;
  setNote: (note: string | null) => void;
};

/** Antrean per crane dibatasi: pesan yang menumpuk tidak membuat crane tertinggal jauh. */
const MAX_QUEUE = 12;

export const onboardOf = (job: StsJob): OnboardBox | null => {
  const s = job.move.ship;
  if (!s) return null;
  return {
    no: job.ctr.no,
    bay: s.bay,
    row: s.row,
    tier: s.tier,
    size: job.size,
    move: 'LOAD',
    line: job.ctr.line,
    status: job.ctr.status,
    type: job.ctr.type === 'tank' ? 'tank' : 'gp',
    high: job.high,
    ctr: job.ctr,
  };
};

/**
 * Angkatan STS langsung (MQTT). Crane memutar satu pekerjaan dari antreannya,
 * melapor saat kontainer terangkat/diletakkan, lalu `finish`. Isi kapal
 * mengikuti lewat `gone` / `added` (lib/stsMove applyLive) sampai penyegaran
 * data dermaga berikutnya membawa keadaan yang sama dari database.
 */
export const useStsLive = create<StsLiveState>((set) => ({
  queue: {},
  gone: [],
  added: {},
  note: null,
  enqueue: (job) =>
    set((s) => {
      const q = s.queue[job.crane] ?? [];
      if (q.some((j) => j.id === job.id)) return {};
      // Yang paling lama MENUNGGU dibuang (bukan yang sedang dikerjakan).
      const next = [...q, job];
      if (next.length > MAX_QUEUE) next.splice(1, next.length - MAX_QUEUE);
      return { queue: { ...s.queue, [job.crane]: next } };
    }),
  picked: (job) =>
    set((s) => {
      const { act, ship, shipFrom } = job.move;
      // Dari lajur truk (load): tidak ada yang berubah di kapal.
      if (act === 'load') return {};
      // Dari kapal: posisi asalnya kosong (discharge = ship, shiftingVessel = shipFrom).
      const from = act === 'discharge' ? ship : shipFrom;
      if (act === 'discharge') rememberContainer(job.ctr);
      const added = Object.fromEntries(Object.entries(s.added).map(([k, list]) => [k, list.filter((o) => o.no !== job.ctr.no)]));
      if (!from) return { added };
      const key = slotKey({ no: job.ctr.no, ...from });
      return { gone: s.gone.includes(key) ? s.gone : [...s.gone, key], added };
    }),
  dropped: (job) =>
    set((s) => {
      if (job.move.act === 'discharge') return {};
      const box = onboardOf(job);
      if (!box) return {};
      const list = (s.added[job.vesselId] ?? []).filter((o) => o.no !== box.no);
      return { added: { ...s.added, [job.vesselId]: [...list, box] } };
    }),
  finish: (crane, id) =>
    set((s) => {
      const q = s.queue[crane];
      if (!q?.length || q[0].id !== id) return {};
      return { queue: { ...s.queue, [crane]: q.slice(1) } };
    }),
  prune: (data) =>
    set((s) => {
      const db = new Set<string>();
      for (const v of data.vessels) for (const o of v.onboard) db.add(`${v.id}|${slotKey(o)}`);
      const inDb = new Set([...db].map((k) => k.slice(k.indexOf('|') + 1)));
      // Diangkat & database sudah tidak mencatatnya di posisi itu → selesai.
      const gone = s.gone.filter((k) => inDb.has(k));
      // Diletakkan & database sudah mencatat posisi yang sama → selesai.
      const added: Record<string, OnboardBox[]> = {};
      let addedChanged = false;
      for (const [vid, list] of Object.entries(s.added)) {
        const keep = list.filter((o) => !db.has(`${vid}|${slotKey(o)}`));
        if (keep.length !== list.length) addedChanged = true;
        if (keep.length) added[vid] = keep;
      }
      if (gone.length === s.gone.length && !addedChanged) return {};
      return { gone, added };
    }),
  setNote: (note) => set({ note }),
}));
