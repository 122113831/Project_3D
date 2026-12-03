import { create } from 'zustand';
import type { DermagaData } from '../lib/types';
import type { HoleBox } from '../three/holes';
import type { QuayFrame } from '../lib/layout';

export type DermagaPick = { kind: 'vessel'; id: string } | { kind: 'crane'; code: string } | null;

type DermagaState = {
  data: DermagaData | null;
  error: string | null;
  /** Kapal / crane yang panelnya terbuka. */
  picked: DermagaPick;
  load: () => Promise<void>;
  pick: (p: DermagaPick) => void;
  /** Nomor kontainer kapal yang ditandai hasil pencarian (kotak kuning). */
  marked: string | null;
  mark: (no: string | null) => void;
  /** Palka yang dibuka MANUAL (klik) per kapal: indeks pasangan bay (boleh beberapa). */
  manualHatch: Record<string, number[]>;
  toggleHatch: (vesselId: string, pair: number) => void;
  /** Pesan singkat untuk panel kapal (mis. palka tak bisa dibuka). */
  notice: { vesselId: string; text: string } | null;
  setNotice: (n: { vesselId: string; text: string } | null) => void;
  /** Kotak lubang air per kapal (palka terbuka) — dibaca Sea. */
  waterHoles: Record<string, HoleBox[]>;
  setWaterHoles: (vesselId: string, boxes: HoleBox[]) => void;
  /** Geometri dermaga yang sedang digambar (untuk generator jalan editor). */
  quayGeom: { q: QuayFrame; x0: number; x1: number } | null;
  setQuayGeom: (g: { q: QuayFrame; x0: number; x1: number } | null) => void;
};

let inflight: Promise<void> | null = null;
let lastText = '';

/**
 * Data dermaga di klien. Modul terpisah dari store lapangan (useYard): dimuat
 * sekali saat komponen Dermaga terpasang dan disegarkan berkala. Bila server
 * menjawab enabled:false (DERMAGA_ENABLED tidak "true"), tidak ada yang
 * digambar dan tidak ada polling.
 */
export const useDermaga = create<DermagaState>((set) => ({
  data: null,
  error: null,
  picked: null,
  marked: null,
  manualHatch: {},
  notice: null,
  waterHoles: {},
  quayGeom: null,
  load: () => {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const res = await fetch('/api/dermaga', { cache: 'no-store' });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
        // Hanya ganti bila isinya berubah: geometri kapal dibangun ulang dari
        // data ini, dan penyegaran berkala biasanya tidak membawa perubahan.
        const text = JSON.stringify(j);
        if (text !== lastText) {
          lastText = text;
          set({ data: j as DermagaData, error: null });
        } else set({ error: null });
      } catch (e) {
        set({ error: e instanceof Error ? e.message : String(e) });
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  },
  pick: (picked) => set({ picked }),
  mark: (marked) => set({ marked }),
  toggleHatch: (vesselId, pair) =>
    set((s) => {
      // Buka/tutup palka ini saja; palka lain yang sudah terbuka tetap terbuka.
      const cur = s.manualHatch[vesselId] ?? [];
      const next = cur.includes(pair) ? cur.filter((p) => p !== pair) : [...cur, pair];
      return { manualHatch: { ...s.manualHatch, [vesselId]: next }, notice: null };
    }),
  setNotice: (notice) => set({ notice }),
  setQuayGeom: (quayGeom) => set({ quayGeom }),
  setWaterHoles: (vesselId, boxes) =>
    set((s) => {
      const prev = s.waterHoles[vesselId] ?? [];
      if (JSON.stringify(prev) === JSON.stringify(boxes)) return {};
      return { waterHoles: { ...s.waterHoles, [vesselId]: boxes } };
    }),
}));
