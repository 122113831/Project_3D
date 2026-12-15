import { isBlocked } from './slots';
import type { YardBlock, YardContainer } from './types';

/**
 * Slot untuk PUTAR ULANG hari lampau.
 *
 * GATE_HIST / GATE_OPERATION dan PRODUCTION_OPERATOR_NEW tidak menyimpan slot.
 * Slot ASLI datang dari HISTORY_CONTAINER (server, readGateDay → history) dan
 * ditempatkan dengan historyPlace. Hanya kalau history tidak mencatatnya,
 * dipakai perkiraan — tanpa itu perjalanannya dibatalkan dan alat tidak
 * pernah bekerja, padahal penanganannya tercatat.
 *
 * Perkiraannya: puncak tumpukan yang masih muat dan tidak dikunci, dipilih
 * tetap menurut nomor kontainer (putar ulang yang sama → slot yang sama).
 * Hanya dipakai saat memutar ulang; aliran langsung tetap menunggu database.
 */

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

export type SlotGuess = { bay: number; row: number; tier: number };

/** Kunci tumpukan untuk `reserved`: blok|bay|row. */
export const stackKey = (block: string, bay: number, row: number) => `${block}|${bay}|${row}`;

/**
 * Puncak tumpukan 20ft yang masih muat di satu blok, dalam urutan tetap
 * menurut nomor kontainer. `reserved` = tumpukan yang sudah dijanjikan ke
 * perjalanan lain (belum ditumpuk) — dilewati supaya dua truk tidak menuju
 * slot yang sama.
 */
/** Tier tertinggi per kolom "bay|row"; 40ft dihitung di kedua bay-nya. */
function heights(containers: readonly YardContainer[]): Map<string, number> {
  const height = new Map<string, number>();
  for (const c of containers) {
    const span = c.size === 40 ? 2 : 1;
    for (let i = 0; i < span; i++) {
      const k = `${c.bay + i}|${c.row}`;
      height.set(k, Math.max(height.get(k) ?? 0, c.tier));
    }
  }
  return height;
}

export function freeStacks(block: YardBlock, ctrNo: string, reserved: ReadonlySet<string> = new Set()): SlotGuess[] {
  const height = heights(block.containers);
  const free: SlotGuess[] = [];
  for (let bay = 0; bay < block.slots; bay++) {
    for (let row = 0; row < block.rows; row++) {
      const tier = (height.get(`${bay}|${row}`) ?? 0) + 1;
      if (tier > block.tiers) continue;
      if (isBlocked(block.blocked ?? [], bay, row, tier)) continue;
      if (reserved.has(stackKey(block.id, bay, row))) continue;
      free.push({ bay, row, tier });
    }
  }
  if (free.length < 2) return free;
  const start = hash(ctrNo) % free.length;
  return [...free.slice(start), ...free.slice(0, start)];
}

/**
 * Slot ASLI dari HISTORY_CONTAINER (server: GateTrip.history) untuk putar
 * ulang. Blok, bay dan row dipakai apa adanya; tier diturunkan ke puncak
 * tumpukan SEKARANG (+ truk putar ulang lain yang menuju tumpukan yang sama,
 * `pending`), karena isi lapangan yang tampil adalah hari ini — tier tercatat
 * bisa sudah terisi kontainer lain atau melayang di atas tumpukan kosong.
 * Kontainernya sendiri tidak dihitung. null = tidak muat, dikunci, atau di
 * luar blok → pemanggil jatuh ke perkiraan.
 */
export function historyPlace(
  block: YardBlock,
  c: YardContainer,
  pending: readonly YardContainer[] = [],
): YardContainer | null {
  const span = c.size === 40 ? 2 : 1;
  if (c.bay < 0 || c.bay + span > block.slots || c.row < 0 || c.row >= block.rows) return null;
  const no = c.no.trim().toUpperCase();
  const others = [...block.containers, ...pending].filter((x) => x.no.trim().toUpperCase() !== no);
  const height = heights(others);
  let top = 0;
  for (let i = 0; i < span; i++) top = Math.max(top, height.get(`${c.bay + i}|${c.row}`) ?? 0);
  const tier = top + 1;
  if (tier > block.tiers) return null;
  for (let i = 0; i < span; i++) if (isBlocked(block.blocked ?? [], c.bay + i, c.row, tier)) return null;
  return { ...c, block: block.id, tier };
}

/**
 * Ambil (D) dari tumpukan yang juga menyimpan kontainer ambil lain yang
 * belum diangkat. Yang tercatat LEBIH TINGGI di history diambil lebih dulu,
 * jadi ia harus tetap di atas — kalau tidak, alat mengangkatnya dari bawah
 * kontainer kita. Kita diselipkan di bawah yang terendah dari mereka, dan
 * mereka naik satu tier. `top` = tier dari historyPlace (puncak + 1), jadi
 * yang naik paling tinggi pun tetap muat.
 */
export function pickupTier(
  top: number,
  histTier: number,
  waiting: readonly { no: string; tier: number; histTier: number }[],
): { tier: number; bumps: { no: string; tier: number }[] } {
  const above = waiting.filter((w) => w.histTier > histTier).sort((a, b) => a.tier - b.tier);
  if (!above.length) return { tier: top, bumps: [] };
  return { tier: above[0].tier, bumps: above.map((w) => ({ no: w.no, tier: w.tier + 1 })) };
}

/** Kontainer pengganti di posisi tertentu — data lain tidak diketahui. */
export function placeholderContainer(no: string, block: string, at: SlotGuess): YardContainer {
  return {
    no: no.trim(),
    size: 20,
    type: 'gp',
    status: 'empty',
    line: 'LAIN',
    block,
    bay: at.bay,
    row: at.row,
    tier: at.tier,
    weightKg: 0,
    vessel: '—',
    inDate: new Date().toISOString().slice(0, 10),
    filled: false,
    damaged: false,
    typeCode: '',
    isoCode: '',
    reefer: false,
    dangerous: false,
  };
}

/**
 * Tujuan perkiraan: blok dicoba bergiliran (mulai dari blok pilihan nomor
 * kontainer, supaya truk tersebar), slot pertama yang `reachable` menurut
 * jaringan jalan diambil. null kalau tidak ada yang muat dan terjangkau.
 */
export function guessDest(
  blocks: readonly YardBlock[],
  ctrNo: string,
  reachable: (block: YardBlock, bay: number) => boolean,
  reserved: ReadonlySet<string> = new Set(),
): { block: YardBlock; c: YardContainer } | null {
  const usable = blocks.filter((b) => b.slots > 0 && b.rows > 0 && b.tiers > 0);
  if (!usable.length) return null;
  const start = hash(`blk:${ctrNo}`) % usable.length;
  for (let i = 0; i < usable.length; i++) {
    const block = usable[(start + i) % usable.length];
    const tried = new Set<number>();
    for (const at of freeStacks(block, ctrNo, reserved)) {
      if (tried.has(at.bay)) continue;
      tried.add(at.bay);
      if (!reachable(block, at.bay)) continue;
      return { block, c: placeholderContainer(ctrNo, block.id, at) };
    }
  }
  return null;
}
