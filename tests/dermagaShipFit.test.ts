import { describe, expect, it } from 'vitest';
import { bayCell, bayCenterX, CELLS, deckPairs, foldX, MIN_CELL, SHIP_ASSET, shipFit, USABLE } from '@/dermaga/lib/shipFit';

const width = (c: { a: number; b: number }) => c.b - c.a;

describe('foldX', () => {
  it('is the identity (centred) when nothing is folded', () => {
    expect(foldX(10, [])).toBeCloseTo(10);
  });

  it('collapses a folded cell onto its aft rack and keeps the hull centred', () => {
    const i = 3;
    const w = width(CELLS[i]);
    const mid = (CELLS[i].a + CELLS[i].b) / 2;
    expect(foldX(mid, [i])).toBeCloseTo(foldX(CELLS[i].a, [i]));
    // Ujung buritan & haluan bergeser setengah lebar sel ke arah tengah.
    expect(foldX(SHIP_ASSET.minX, [i])).toBeCloseTo(SHIP_ASSET.minX + w / 2);
    expect(foldX(-SHIP_ASSET.minX, [i])).toBeCloseTo(-SHIP_ASSET.minX - w / 2);
  });
});

describe('shipFit', () => {
  it('keeps the vessel exactly LOA long', () => {
    const f = shipFit(172, 25.9, 9.5, 4);
    const len = (foldX(-SHIP_ASSET.minX, f.folded) - foldX(SHIP_ASSET.minX, f.folded)) * f.sx;
    expect(len).toBeCloseTo(172);
  });

  it('folds cells until a 40ft fits between the racks', () => {
    for (const loa of [143, 172, 180, 300]) {
      const f = shipFit(loa, 25, null, 1);
      for (const c of f.cells) expect(width(c)).toBeGreaterThanOrEqual(MIN_CELL - 0.6);
      expect(f.boxScaleX).toBe(1);
    }
  });

  it('keeps at least one cargo cell per bay pair, shrinking boxes only if it must', () => {
    const f = shipFit(142.7, 18.3, null, 9);
    expect(f.cells.length).toBeGreaterThanOrEqual(9);
    expect(f.boxScaleX).toBeLessThanOrEqual(1);
    expect(f.boxScaleX).toBeGreaterThan(0.75);
  });

  it('never offers the tapered bow or stern cells for cargo', () => {
    expect(USABLE[0]).toBe(false);
    expect(USABLE[CELLS.length - 1]).toBe(false);
    const f = shipFit(172, 25.9, 9.5, 14);
    // Sel muatan pertama dari haluan ada di belakang sel haluan yang menyempit.
    const bowCellEnd = foldX(CELLS[CELLS.length - 1].a, f.folded) * f.sx;
    expect(f.cells[0].b).toBeLessThanOrEqual(bowCellEnd + 1e-6);
  });

  it('gives every cargo cell a deck height above water and a hull wide enough for the rows', () => {
    const f = shipFit(172, 25.9, 9.5, 4);
    for (const c of f.cells) {
      expect(c.deck).toBeGreaterThan(0);
      expect(c.half).toBeGreaterThan(6.2 * f.sz - 1e-9);
    }
  });

  it('caps the draft so the hull stands clear of the water', () => {
    const f = shipFit(172, 25.9, 9.5, 4);
    expect(f.draft).toBeLessThanOrEqual(f.depth * 0.3 + 1e-9);
    expect(f.deckBase).toBeGreaterThan(0);
  });

  it('lists cells from the bow, without overlap', () => {
    const f = shipFit(180, 30, null, 7);
    for (let i = 1; i < f.cells.length; i++) expect(f.cells[i].b).toBeLessThanOrEqual(f.cells[i - 1].a + 1e-9);
  });
});

describe('bayCenterX', () => {
  const f = shipFit(172, 25.9, 9.5, 4);
  const inCell = (x: number, len: number, k: number) => {
    const c = f.cells[k];
    return x - len / 2 >= c.a - 1e-6 && x + len / 2 <= c.b + 1e-6;
  };

  it('puts a 40ft (bay 02) fully inside the first cell from the bow', () => {
    expect(inCell(bayCenterX(f, 2, 40)!, 12.19, 0)).toBe(true);
  });

  it('puts both 20ft bays of a pair inside the same cell, 01 forward of 03', () => {
    const x1 = bayCenterX(f, 1, 20)!;
    const x3 = bayCenterX(f, 3, 20)!;
    expect(x1).toBeGreaterThan(x3);
    expect(inCell(x1, 6.06, 0) && inCell(x3, 6.06, 0)).toBe(true);
    expect(x1 - x3).toBeGreaterThanOrEqual(6.06);
  });

  it('moves to the next cell aft for the next pair', () => {
    expect(inCell(bayCenterX(f, 6, 40)!, 12.19, 1)).toBe(true);
    expect(inCell(bayCenterX(f, 5, 20)!, 6.06, 1)).toBe(true);
  });

  it('places an even 40ft bay N exactly between 20ft bays N-1 and N+1 (02 = 01+03, 06 = 05+07, 14 = 13+15)', () => {
    for (const n of [2, 6, 10, 14]) {
      const x40 = bayCenterX(f, n, 40)!;
      expect(x40).toBeCloseTo((bayCenterX(f, n - 1, 20)! + bayCenterX(f, n + 1, 20)!) / 2);
      // Panjang 40ft menutup kedua posisi 20ft-nya.
      expect(x40 + 12.19 / 2).toBeGreaterThanOrEqual(bayCenterX(f, n - 1, 20)! + 6.06 / 2 - 0.4);
      expect(x40 - 12.19 / 2).toBeLessThanOrEqual(bayCenterX(f, n + 1, 20)! - 6.06 / 2 + 0.4);
    }
  });

  it('returns null beyond the last cell', () => {
    expect(bayCenterX(f, 4 * f.cells.length + 1, 20)).toBeNull();
  });
});

describe('deckPairs', () => {
  it('counts bay pairs from deck containers only', () => {
    expect(deckPairs([{ bay: 15, tier: 82 }, { bay: 33, tier: 4 }])).toBe(4);
  });

  it('is at least one', () => {
    expect(deckPairs([])).toBe(1);
  });
});

describe('bayCell', () => {
  it('maps a bay pair to its cell from the bow', () => {
    const f = shipFit(172, 25.9, 9.5, 4);
    expect(bayCell(f, 1)).toBe(f.cells[0]);
    expect(bayCell(f, 6)).toBe(f.cells[1]);
  });
});
