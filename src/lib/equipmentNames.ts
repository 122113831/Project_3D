/**
 * Nama alat untuk papan label dan panel editor — MURNI, supaya diuji.
 *
 * Nama = kode alat yang diisi di panel (LayoutEquipment.code, sama dengan
 * KODE_ALAT di database). Bila kosong, dibuat urut per jenis: RTG01, RTG02,
 * STS01, ITV01, TRK01. Area parkir tidak diberi label (papan namanya sendiri
 * sudah ada) dan tidak membawa alat.
 * (awalan + nomor), lewat rsUnits — sumber yang sama dengan RsWorks.
 */
import { equipmentFootprint, type EquipmentKind, type LayoutEquipment } from './layout';
import { PITCH } from './constants';
import { rsUnits } from './rsPlan';

export type EquipmentLabel = {
  /** id alat (untuk RS juga kunci pekerjaan RsWorks). */
  key: string;
  name: string;
  type: string;
  /** Cara label mengikuti alat yang bekerja. */
  group: 'rtg' | 'rs' | 'other';
  /** Dari tabel penugasan (applyAreaCodes): true = ditugaskan, false = tanpa penugasan, kosong = tidak diperiksa. */
  assigned?: boolean;
  /** Area kerjanya, mis. '5A · slot 1–19'. */
  area?: string;
  x: number;
  y: number;
  z: number;
};

const RTG_KINDS = new Set<EquipmentKind>(['rtg', 'rtgAsset', 'rtgDetail', 'rtgDetail2']);

/** Jenis alat yang diberi label, awalan nama otomatis, dan nama jenisnya. */
const NAMED: Partial<Record<EquipmentKind, { prefix: string; type: string }>> = {
  rtg: { prefix: 'RTG', type: 'RTG' },
  rtgAsset: { prefix: 'RTG', type: 'RTG' },
  rtgDetail: { prefix: 'RTG', type: 'RTG' },
  rtgDetail2: { prefix: 'RTG', type: 'RTG' },
  reachStacker: { prefix: 'RS', type: 'Reach stacker' },
  sts: { prefix: 'STS', type: 'STS crane' },
  itv: { prefix: 'ITV', type: 'ITV' },
  truck: { prefix: 'TRK', type: 'Truck' },
};

/** Jenis alat yang punya kode (dan isian kode di panel editor). */
export const hasEquipmentCode = (kind: EquipmentKind) => kind in NAMED;

/** Nama otomatis tiap alat bernama, menurut urutan di tata letak. */
function autoNames(items: readonly LayoutEquipment[]): Map<string, string> {
  const count = new Map<string, number>();
  const out = new Map<string, string>();
  for (const it of items) {
    const n = NAMED[it.kind];
    if (!n) continue;
    const k = (count.get(n.prefix) ?? 0) + 1;
    count.set(n.prefix, k);
    out.set(it.id, `${n.prefix}${String(k).padStart(2, '0')}`);
  }
  return out;
}

/** Nama yang tampil untuk satu alat (kode isian, atau nama otomatis). */
export function equipmentName(items: readonly LayoutEquipment[], id: string): string {
  const it = items.find((e) => e.id === id);
  return it?.code?.trim() || autoNames(items).get(id) || '';
}

export function equipmentLabels(items: readonly LayoutEquipment[]): EquipmentLabel[] {
  const auto = autoNames(items);
  const out: EquipmentLabel[] = [];
  for (const it of items) {
    const n = NAMED[it.kind];
    if (!n || it.kind === 'reachStacker') continue;
    out.push({
      key: it.id,
      name: it.code?.trim() || auto.get(it.id)!,
      type: n.type,
      group: RTG_KINDS.has(it.kind) ? 'rtg' : 'other',
      x: it.x,
      y: equipmentFootprint(it).y + 1.5,
      z: it.z,
    });
  }
  // RS: kunci & kode sama dengan RsWorks (rsUnits). Nama RS
  // lepas yang kosong mengikuti urutan RS di atas (RS01, RS02, …).
  for (const u of rsUnits(items)) {
    out.push({ key: u.key, name: u.code, type: 'Reach stacker', group: 'rs', x: u.x, y: 8.5, z: u.z });
  }
  return out;
}

/** Area kerja aktif satu alat (CORE_ASSIGNED_RTG_AREA). */
export type AreaAssignment = { code: string; block: string; from: number | null; to: number | null };
type BlockGeom = { id: string; originX: number; originZ: number; slots: number; rows: number; rot?: number };

const areaText = (a: AreaAssignment) => `${a.block} · slot ${a.from ?? '?'}–${a.to ?? '?'}`;

/**
 * Posisi alat di sepanjang blok yang ia naungi (meter dari ujung slot 1), atau
 * null bila tidak berdiri di blok itu. Blok berputar terhadap pusatnya.
 */
function alongBlock(b: BlockGeom, x: number, z: number): number | null {
  const len = b.slots * PITCH.teu;
  const wid = b.rows * PITCH.row;
  const cx = b.originX + len / 2;
  const cz = b.originZ + wid / 2;
  const rot = b.rot ?? 0;
  const X = x - cx;
  const Z = z - cz;
  const u = X * Math.cos(rot) - Z * Math.sin(rot);
  const v = X * Math.sin(rot) + Z * Math.cos(rot);
  // RTG berdiri di atas blok, sumbunya sedikit ke sisi lajur truk.
  if (Math.abs(u) > len / 2 + 8 || Math.abs(v) > wid / 2 + 10) return null;
  return u + len / 2;
}

/**
 * Kode alat dari tabel penugasan (CORE_ASSIGNED_RTG_AREA), MURNI.
 *
 * - RTG yang berdiri di sebuah blok diberi kode alat yang ditugaskan ke blok
 *   itu (mis. blok 5A → RTG22). Beberapa RTG di satu blok dipasangkan dengan
 *   areanya menurut urutan slot. Area reach stacker (RS…) tidak dipakai untuk
 *   RTG. RTG di blok tanpa penugasan tetap bernama dari tata letak, ditandai
 *   assigned = false.
 * - Reach stacker yang kodenya punya area ditandai assigned + areanya.
 * - Alat lain tidak diubah.
 */
export function applyAreaCodes(
  labels: readonly EquipmentLabel[],
  blocks: readonly BlockGeom[],
  areas: readonly AreaAssignment[],
): EquipmentLabel[] {
  if (!areas.length) return [...labels];
  const out = [...labels];
  const onBlock = new Map<string, { i: number; at: number }[]>();
  out.forEach((l, i) => {
    if (l.group !== 'rtg') return;
    for (const b of blocks) {
      const at = alongBlock(b, l.x, l.z);
      if (at === null) continue;
      onBlock.set(b.id, [...(onBlock.get(b.id) ?? []), { i, at }]);
      return;
    }
  });
  const assignedRtg = new Set<number>();
  for (const [block, rtgs] of onBlock) {
    const list = areas
      .filter((a) => a.block.toUpperCase() === block.toUpperCase() && !/^RS/i.test(a.code))
      .sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
    rtgs.sort((a, b) => a.at - b.at);
    rtgs.forEach((r, k) => {
      const a = list[k];
      if (!a) return;
      out[r.i] = { ...out[r.i], name: a.code, assigned: true, area: areaText(a) };
      assignedRtg.add(r.i);
    });
  }
  return out.map((l, i) => {
    if (l.group === 'rtg') return assignedRtg.has(i) ? l : { ...l, assigned: false };
    if (l.group === 'rs') {
      const mine = areas.filter((a) => a.code.toUpperCase() === l.name.toUpperCase());
      return mine.length ? { ...l, assigned: true, area: mine.map(areaText).join(', ') } : { ...l, assigned: false };
    }
    return l;
  });
}
