import type { YardContainer } from '@/lib/types';

/**
 * Indeks kontainer di atas kapal untuk kotak cari HUD (lewat
 * lib/searchProviders). Diisi tiap Vessel dengan posisi DUNIA kontainernya;
 * kontainer palka/tanpa posisi memakai pusat kapal.
 */
export type ShipEntry = {
  no: string;
  vessel: string;
  where: string;
  /** Posisi dunia (pusat kontainer, atau pusat kapal bila tidak digambar). */
  x: number;
  y: number;
  z: number;
  /** Digambar di dek (bisa ditandai); false = di palka / tanpa posisi. */
  drawn: boolean;
  ctr: YardContainer;
};

const byVessel = new Map<string, ShipEntry[]>();
const listeners = new Set<() => void>();

export function setVesselEntries(vesselId: string, entries: ShipEntry[] | null) {
  if (entries) byVessel.set(vesselId, entries);
  else byVessel.delete(vesselId);
  listeners.forEach((l) => l());
}

export function onEntriesChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Nomor persis lebih dulu, lalu yang memuat teks — sama dengan pencarian lapangan. */
export function findEntry(q: string): ShipEntry | null {
  const all = [...byVessel.values()].flat();
  const norm = (s: string) => s.replace(/\s+/g, '').toUpperCase();
  return all.find((e) => norm(e.no) === q) ?? all.find((e) => norm(e.no).includes(q)) ?? null;
}

export const allEntryNumbers = () => [...byVessel.values()].flat().map((e) => e.no);

/** Pusat dunia & panjang tiap kapal (untuk "fokus ke kapal" di dashboard). */
const centers = new Map<string, { x: number; z: number; loa: number }>();
export const setVesselCenter = (vesselId: string, c: { x: number; z: number; loa: number } | null) => {
  if (c) centers.set(vesselId, c);
  else centers.delete(vesselId);
};
export const vesselCenter = (vesselId: string) => centers.get(vesselId) ?? null;
