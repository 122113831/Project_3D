import { describe, expect, it } from 'vitest';
import { LOD_CHUNK_SLOTS, LOD_EAGER_MAX, chunkSlotsFor, lodChunkOf, selectNear } from '@/lib/lodBudget';

const chunk = (key: string, count: number, near = false) => ({ key, count, near });

describe('selectNear (model detail dibatasi jumlah kontainer, bukan jumlah blok)', () => {
  it('details everything nearby when the yard is sparse', () => {
    // Data sekarang: ±65 kontainer per blok — semua potongan terdekat muat.
    const ranked = [chunk('4A#0', 20), chunk('4A#1', 25), chunk('4B#0', 30), chunk('4C#0', 40)];
    expect([...selectNear(ranked, 300, 60)]).toEqual(['4A#0', '4A#1', '4B#0', '4C#0']);
  });

  it('stops at the budget when the yard is full', () => {
    // Yard penuh: 90 kontainer per potongan, anggaran 300 → tiga potongan terdekat.
    const ranked = Array.from({ length: 10 }, (_, i) => chunk(`4A#${i}`, 90));
    expect([...selectNear(ranked, 300, 60)]).toEqual(['4A#0', '4A#1', '4A#2']);
  });

  it('never details more than budget + slack, whatever the count', () => {
    for (const per of [5, 30, 60, 90, 150]) {
      const ranked = Array.from({ length: 200 }, (_, i) => chunk(`b#${i}`, per, true));
      const total = [...selectNear(ranked, 300, 60)].reduce((s) => s + per, 0);
      expect(total).toBeLessThanOrEqual(360);
    }
  });

  it('keeps an already detailed chunk inside the slack so it does not flicker', () => {
    const ranked = [chunk('a', 120), chunk('b', 120), chunk('c', 100, true)];
    // 340 > 300, tetapi c sudah detail dan masih di dalam 300 + 60.
    expect(selectNear(ranked, 300, 60).has('c')).toBe(true);
    // Belum detail: tidak dinaikkan melewati anggaran.
    expect(selectNear([chunk('a', 120), chunk('b', 120), chunk('c', 100)], 300, 60).has('c')).toBe(false);
  });

  it('keeps nearest-first order: a far small chunk cannot jump the queue', () => {
    const ranked = [chunk('near', 280), chunk('mid', 90), chunk('far', 10)];
    expect([...selectNear(ranked, 300, 60)]).toEqual(['near']);
  });
});

describe('lodChunkOf', () => {
  it('groups consecutive slots into chunks', () => {
    expect(LOD_CHUNK_SLOTS).toBe(3);
    expect([0, 1, 2, 3, 5, 6].map((b) => lodChunkOf(b))).toEqual([0, 0, 0, 1, 1, 2]);
    expect(lodChunkOf(-1)).toBe(0);
  });
});

describe('chunkSlotsFor (ukuran potongan menurut kepadatan blok)', () => {
  it('keeps a sparse block whole, like the old per-block LOD', () => {
    expect(chunkSlotsFor(27, 65)).toBe(27);
    expect(chunkSlotsFor(12, 8)).toBe(12);
    expect(chunkSlotsFor(27, 0)).toBe(27);
  });

  it('cuts a full block into the narrowest chunks', () => {
    expect(chunkSlotsFor(27, 810)).toBe(3);
    expect(chunkSlotsFor(27, 2000)).toBe(3);
  });

  it('aims at about 90 containers per chunk in between', () => {
    const slots = 27;
    const count = 300;
    const width = chunkSlotsFor(slots, count);
    expect(width).toBe(9);
    expect((count / slots) * width).toBeLessThanOrEqual(100);
  });

  it('chunk index follows the width', () => {
    expect([0, 8, 9, 26].map((b) => lodChunkOf(b, 9))).toEqual([0, 0, 1, 2]);
  });
});

describe('LOD_EAGER_MAX (yard kecil memasang semua detail sejak awal)', () => {
  it('covers the depot and current terminal data but not a full 12k yard', () => {
    expect(1101).toBeLessThanOrEqual(LOD_EAGER_MAX);
    expect(11808).toBeGreaterThan(LOD_EAGER_MAX);
  });
});
