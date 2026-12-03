import { describe, expect, it } from 'vitest';
import { deckCountInPair, hatchPlan, holdBoxes, pairLabel, pairOf } from '@/dermaga/lib/hatch';
import { bayCenterX, shipFit } from '@/dermaga/lib/shipFit';
import type { HatchRecord, OnboardBox } from '@/dermaga/lib/types';

const ctr = { no: 'X', size: 20 as const, type: 'gp' as const, status: 'full' as const, line: 'L', block: '—', bay: -1, row: -1, tier: 0, weightKg: 0, vessel: 'V', inDate: '—', filled: true, damaged: false, reefer: false, dangerous: false, typeCode: 'DRY', isoCode: '' };
const box = (bay: number, row: number, tier: number, size: 20 | 40 = 20, high = false): OnboardBox => ({
  no: `B${bay}R${row}T${tier}`, bay, row, tier, size, move: 'LOAD', line: 'L', status: 'full', type: 'gp', high, ctr,
});
const rec = (bay: number, state: 'OPEN' | 'CLOSE', at = '2024-09-26T09:00:00.000Z', place: 'L' | 'S' = 'L'): HatchRecord => ({ bay, state, place, crane: 'QC01', at, panels: 1 });

describe('pairOf / pairLabel', () => {
  it('groups 01/02/03 into hatch 02 and 05/06/07 into hatch 06', () => {
    expect([1, 2, 3].map(pairOf)).toEqual([0, 0, 0]);
    expect([5, 6, 7].map(pairOf)).toEqual([1, 1, 1]);
    expect(pairLabel(1)).toBe('06');
  });
});

describe('hatchPlan', () => {
  it('opens a hatch whose latest HATCH_MOVES event is OPEN', () => {
    const p = hatchPlan({ onboard: [], hatches: [rec(6, 'OPEN')] }, 8, []);
    expect(p.open.map((h) => [h.pair, h.record?.crane, h.manual])).toEqual([[1, 'QC01', false]]);
  });

  it('keeps it closed when the latest event is CLOSE', () => {
    const p = hatchPlan({ onboard: [], hatches: [rec(6, 'CLOSE', '2024-09-26T10:00:00.000Z'), rec(6, 'OPEN', '2024-09-26T09:00:00.000Z')] }, 8, []);
    expect(p.open).toEqual([]);
  });

  it('uses the newest event across bay numbers of the same hatch (01 and 02)', () => {
    const p = hatchPlan({ onboard: [], hatches: [rec(1, 'OPEN', '2024-09-26T09:00:00.000Z'), rec(2, 'CLOSE', '2024-09-26T11:00:00.000Z')] }, 8, []);
    expect(p.open).toEqual([]);
  });

  it('opens the clicked hatch', () => {
    const p = hatchPlan({ onboard: [], hatches: [] }, 8, [3]);
    expect(p.open.map((h) => [h.pair, h.manual])).toEqual([[3, true]]);
  });

  it('keeps the first clicked hatch open when a neighbouring one is opened', () => {
    const p = hatchPlan({ onboard: [], hatches: [] }, 8, [2, 3]);
    expect(p.open.map((h) => h.pair)).toEqual([2, 3]);
  });

  it('blocks opening while deck containers still sit on that hatch', () => {
    const onboard = [box(1, 0, 82), box(3, 1, 84)];
    const p = hatchPlan({ onboard, hatches: [rec(1, 'OPEN')] }, 8, [0]);
    expect(p.open).toEqual([]);
    expect(p.blocked[0]).toMatchObject({ pair: 0, deckCount: 2, manual: true });
    expect(deckCountInPair(onboard, 0)).toBe(2);
  });

  it('ignores hatches beyond the cargo cells', () => {
    expect(hatchPlan({ onboard: [], hatches: [rec(41, 'OPEN')] }, 4, [9]).open).toEqual([]);
  });
});

describe('holdBoxes', () => {
  const fit = shipFit(172, 25.9, 9.5, 4);
  const bayX = (bay: number, size: 20 | 40) => bayCenterX(fit, bay, size);

  it('stacks hold tiers from the hold floor upward, below the deck', () => {
    const v = { onboard: [box(6, 0, 2, 40, true), box(6, 0, 4, 40, true)], bays: [{ bay: 5, rowsDeck: 9, rowsHold: 7, tiersDeck: 3, tiersHold: 4 }] };
    const hb = holdBoxes(v, fit, 1, bayX);
    expect(hb).toHaveLength(2);
    const [lo, hi] = hb.sort((a, b) => a.y - b.y);
    expect(hi.y - lo.y).toBeCloseTo(2.9 + 0.01);
    expect(hi.y + hi.h / 2).toBeLessThan(fit.cells[1].deck);
  });

  it('only returns hold containers of the requested hatch', () => {
    const v = { onboard: [box(6, 0, 2), box(1, 0, 2), box(6, 0, 82)], bays: [] };
    expect(holdBoxes(v, fit, 1, bayX).map((h) => h.box.bay)).toEqual([6]);
  });
});
