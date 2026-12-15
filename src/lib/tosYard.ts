import { placeholderContainer } from './replayGuess';
import type { YardPosition } from './liveEvents';
import type { YardMove } from './tosMessage';
import type { YardBlock, YardContainer } from './types';

/**
 * Pesan TOS lapangan tanpa truk (keputusan pengguna 2026-12-14: truk ITV
 * dermaga ↔ blok tetap mati) — MURNI supaya diuji:
 *
 *   stackDisc    kontainer bongkaran MUNCUL di slot blok (yBlock/ySlot/…)
 *   unstackLoad  kontainer muatan DIANGKAT dari blok (lalu naik kapal)
 *
 * `shifting` tidak di sini: hub menjadikannya relokasi SHIFT (RTG).
 */

/**
 * Slot pesan → posisi di blok. YARD_SLOT ganjil = 20ft; genap = 40ft yang
 * membentang di antara dua ganjil (pangkalnya ganjil sebelumnya) — konvensi
 * yang sama dengan pembaca HISTORY_CONTAINER (depot.ts historyOf).
 */
export function slotOf(p: YardPosition, size: 20 | 40): { bay: number; row: number; tier: number; size: 20 | 40 } | null {
  if (p.slot < 1 || p.row < 1 || p.tier < 1) return null;
  const even = p.slot % 2 === 0;
  return { bay: ((even ? p.slot - 1 : p.slot) - 1) / 2, row: p.row - 1, tier: p.tier, size: even ? 40 : size };
}

export type YardMoveResult =
  | { kind: 'add'; c: YardContainer; note: string }
  | { kind: 'remove'; c: YardContainer; note: string }
  | { kind: 'skip'; note: string };

/**
 * Apa yang terjadi di lapangan untuk satu pesan. `known` = data kontainer
 * bila diketahui (dititipkan STS / dibaca database), `inYard` = kontainer
 * itu di lapangan sekarang (bila ada).
 */
export function yardMoveResult(
  m: YardMove,
  blocks: readonly Pick<YardBlock, 'id' | 'slots' | 'rows' | 'tiers'>[],
  known: YardContainer | null,
  inYard: YardContainer | null,
): YardMoveResult {
  if (m.act === 'unstackLoad') {
    if (!inYard) return { kind: 'skip', note: `TOS unstackLoad ${m.ctrNo}: not in the yard` };
    return { kind: 'remove', c: inYard, note: `TOS unstackLoad ${m.ctrNo} from ${inYard.block}-${inYard.bay * 2 + 1}/${inYard.row + 1}/${inYard.tier}` };
  }
  if (m.act !== 'stackDisc') return { kind: 'skip', note: `TOS ${m.act} ${m.ctrNo}: handled elsewhere` };
  const p = m.to;
  if (!p) return { kind: 'skip', note: `TOS stackDisc ${m.ctrNo}: no yard slot in the message` };
  const block = blocks.find((b) => b.id.toUpperCase() === p.block.toUpperCase());
  if (!block) return { kind: 'skip', note: `TOS stackDisc ${m.ctrNo}: block ${p.block} is not in the layout` };
  const base = known ?? inYard ?? placeholderContainer(m.ctrNo, block.id, { bay: 0, row: 0, tier: 1 });
  const s = slotOf(p, base.size === 40 ? 40 : 20);
  if (!s || s.bay + (s.size === 40 ? 2 : 1) > block.slots || s.row >= block.rows || s.tier > block.tiers) {
    return { kind: 'skip', note: `TOS stackDisc ${m.ctrNo}: slot ${p.block}-${p.slot}/${p.row}/${p.tier} is outside the block` };
  }
  const c: YardContainer = { ...base, no: m.ctrNo, block: block.id, bay: s.bay, row: s.row, tier: s.tier, size: s.size };
  return { kind: 'add', c, note: `TOS stackDisc ${m.ctrNo} → ${block.id}-${p.slot}/${p.row}/${p.tier}` };
}
