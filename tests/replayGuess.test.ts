import { describe, expect, it } from 'vitest';
import { freeStacks, guessDest, historyPlace, pickupTier, placeholderContainer, stackKey } from '@/lib/replayGuess';
import { makeRoute, sampleRoute, trimToStraight } from '@/lib/roadGraph';
import type { YardBlock } from '@/lib/types';

const block = (id: string, over: Partial<YardBlock> = {}): YardBlock => ({
  id,
  originX: 0,
  originZ: 0,
  slots: 3,
  rows: 2,
  tiers: 2,
  slotStep: 2,
  rot: 0,
  truckLane: 'L',
  slotStart: 'L',
  containers: [],
  ...over,
});

describe('freeStacks (slot perkiraan putar ulang)', () => {
  it('returns the top of every stack that still has room, skipping full, locked and reserved stacks', () => {
    const b = block('A', {
      containers: [
        placeholderContainer('FULL0000001', 'A', { bay: 0, row: 0, tier: 1 }),
        placeholderContainer('FULL0000002', 'A', { bay: 0, row: 0, tier: 2 }),
        placeholderContainer('HALF0000001', 'A', { bay: 1, row: 0, tier: 1 }),
      ],
      blocked: [{ bay: 2, row: 1, tier: 1 }],
    });
    const free = freeStacks(b, 'ABCU1234567', new Set([stackKey('A', 2, 0)]));
    const keys = free.map((f) => `${f.bay}/${f.row}/${f.tier}`).sort();
    // 0/0 penuh, 2/1 dikunci, 2/0 sudah dijanjikan ke truk lain.
    expect(keys).toEqual(['0/1/1', '1/0/2', '1/1/1']);
  });

  it('counts a 40ft container on both bays it covers', () => {
    const forty = { ...placeholderContainer('LONG0000001', 'A', { bay: 0, row: 0, tier: 2 }), size: 40 as const };
    const b = block('A', { slots: 2, rows: 1, containers: [forty] });
    expect(freeStacks(b, 'X')).toEqual([]);
  });

  it('picks the same slot for the same container every time', () => {
    const b = block('A');
    expect(freeStacks(b, 'MSKU0000001')[0]).toEqual(freeStacks(b, 'MSKU0000001')[0]);
  });
});

describe('guessDest', () => {
  it('skips bays the trucks cannot reach and full blocks', () => {
    const full = block('F', { slots: 1, rows: 1, tiers: 1, containers: [placeholderContainer('Z', 'F', { bay: 0, row: 0, tier: 1 })] });
    const open = block('O');
    const dest = guessDest([full, open], 'TGHU7654321', (_b, bay) => bay === 2);
    expect(dest?.block.id).toBe('O');
    expect(dest?.c.bay).toBe(2);
    expect(dest?.c.no).toBe('TGHU7654321');
  });

  it('returns null when nothing is reachable', () => {
    expect(guessDest([block('A')], 'X', () => false)).toBeNull();
  });
});

describe('trimToStraight (area tunggu tidak di tengah tikungan)', () => {
  it('cuts a route that ends inside a bend back to its last straight part', () => {
    // Lurus 40 m ke +X, lalu membelok 90° ke -Z dan berhenti 5 m setelahnya.
    const pts = [{ x: 0, z: 0 }, { x: 40, z: 0 }];
    for (let i = 1; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      pts.push({ x: 40 + Math.sin(a) * 6, z: -(1 - Math.cos(a)) * 6 });
    }
    pts.push({ x: 46, z: -11 });
    const r = makeRoute(pts);
    const end = sampleRoute(r, r.length).ry;
    expect(Math.abs(end)).toBeGreaterThan(0.3); // ujung asli miring
    const t = trimToStraight(r);
    expect(t.length).toBeLessThan(r.length);
    expect(Math.abs(sampleRoute(t, t.length).ry)).toBeLessThan(0.06);
    expect(Math.abs(sampleRoute(t, t.length - 16).ry)).toBeLessThan(0.06);
  });

  it('leaves a route that already ends straight unchanged', () => {
    const r = makeRoute([{ x: 0, z: 0 }, { x: 30, z: 0 }]);
    expect(trimToStraight(r)).toBe(r);
  });
});

describe('historyPlace (slot asli dari HISTORY_CONTAINER)', () => {
  const at = (no: string, bay: number, row: number, tier: number, size: 20 | 40 = 20) => ({
    ...placeholderContainer(no, 'A', { bay, row, tier }),
    size,
  });

  it('keeps block, bay and row; tier sits on top of the stack as it is now', () => {
    const b = block('A', { tiers: 4, containers: [at('NOW0000001', 1, 0, 1)] });
    // Tercatat di tier 3, tapi tumpukan sekarang setinggi 1 → tier 2, tidak melayang.
    expect(historyPlace(b, at('HIST000001', 1, 0, 3))).toMatchObject({ block: 'A', bay: 1, row: 0, tier: 2 });
    // Tumpukan kosong: tier 1, walau tercatat tier 3.
    expect(historyPlace(b, at('HIST000002', 0, 1, 3))?.tier).toBe(1);
  });

  it('stacks two pending trucks for the same stack on top of each other', () => {
    const b = block('A', { tiers: 4 });
    const first = historyPlace(b, at('HIST000001', 0, 0, 1))!;
    expect(historyPlace(b, at('HIST000002', 0, 0, 2), [first])?.tier).toBe(2);
  });

  it('ignores the container itself (already added for a pick-up)', () => {
    const b = block('A', { tiers: 4, containers: [at('SELF000001', 0, 0, 1)] });
    expect(historyPlace(b, at('SELF000001', 0, 0, 1))?.tier).toBe(1);
  });

  it('a 40ft looks at both bays it covers', () => {
    const b = block('A', { tiers: 4, containers: [at('NOW0000001', 1, 0, 2)] });
    expect(historyPlace(b, at('LONG000001', 0, 0, 1, 40))?.tier).toBe(3);
  });

  it('null when the stack is full, locked, or the slot lies outside the block', () => {
    const full = block('A', { tiers: 1, containers: [at('NOW0000001', 0, 0, 1)] });
    expect(historyPlace(full, at('HIST000001', 0, 0, 1))).toBeNull();
    const locked = block('A', { blocked: [{ bay: 0, row: 0, tier: 1 }] });
    expect(historyPlace(locked, at('HIST000001', 0, 0, 1))).toBeNull();
    expect(historyPlace(block('A'), at('HIST000001', 5, 0, 1))).toBeNull();
    expect(historyPlace(block('A'), at('HIST000001', 2, 0, 1, 40))).toBeNull();
    expect(historyPlace(block('A'), at('HIST000001', 0, 4, 1))).toBeNull();
  });
});

describe('pickupTier (dua ambil dari satu tumpukan)', () => {
  it('no other pick-up waiting above: keeps the top-of-stack tier', () => {
    expect(pickupTier(3, 4, [])).toEqual({ tier: 3, bumps: [] });
    // Yang menunggu tercatat LEBIH RENDAH: kita di atasnya, seperti biasa.
    expect(pickupTier(4, 5, [{ no: 'LOW', tier: 3, histTier: 4 }])).toEqual({ tier: 4, bumps: [] });
  });

  it('goes UNDER a waiting pick-up that was recorded higher, which moves up one tier', () => {
    // KJSS tercatat tier 5, sudah di tier 3; RCLU tercatat tier 4 datang kemudian.
    expect(pickupTier(4, 4, [{ no: 'KJSS', tier: 3, histTier: 5 }])).toEqual({ tier: 3, bumps: [{ no: 'KJSS', tier: 4 }] });
  });

  it('several recorded higher: under the lowest of them, all of them move up', () => {
    const r = pickupTier(5, 2, [
      { no: 'A', tier: 3, histTier: 4 },
      { no: 'B', tier: 4, histTier: 6 },
    ]);
    expect(r).toEqual({ tier: 3, bumps: [{ no: 'A', tier: 4 }, { no: 'B', tier: 5 }] });
  });
});
