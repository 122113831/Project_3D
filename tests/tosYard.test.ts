import { describe, expect, it } from 'vitest';
import { placeholderContainer } from '@/lib/replayGuess';
import type { YardMove } from '@/lib/tosMessage';
import { slotOf, yardMoveResult } from '@/lib/tosYard';

const blocks = [{ id: '4A', slots: 30, rows: 6, tiers: 5 }];
const stack = (slot: number, row = 4, tier = 2): YardMove => ({ act: 'stackDisc', ctrNo: 'DISC1', from: null, to: { block: '4a', slot, row, tier }, equipment: 'RTG21', at: '' });

describe('slotOf', () => {
  it('odd slot = 20ft position; even slot = 40ft starting at the odd slot before it', () => {
    expect(slotOf({ block: 'A', slot: 13, row: 4, tier: 2 }, 20)).toEqual({ bay: 6, row: 3, tier: 2, size: 20 });
    expect(slotOf({ block: 'A', slot: 24, row: 6, tier: 3 }, 20)).toEqual({ bay: 11, row: 5, tier: 3, size: 40 });
    expect(slotOf({ block: 'A', slot: 0, row: 1, tier: 1 }, 20)).toBeNull();
  });
});

describe('yardMoveResult', () => {
  it('stackDisc: the discharged container appears at the slot, with the data the crane left', () => {
    const known = { ...placeholderContainer('DISC1', '—', { bay: 0, row: 0, tier: 1 }), line: 'MSL', size: 40 as const };
    const r = yardMoveResult(stack(13), blocks, known, null);
    expect(r).toMatchObject({ kind: 'add', c: { no: 'DISC1', block: '4A', bay: 6, row: 3, tier: 2, line: 'MSL', size: 40 } });
  });

  it('stackDisc without data: a placeholder; unknown block or outside the block: skipped', () => {
    expect(yardMoveResult(stack(13), blocks, null, null)).toMatchObject({ kind: 'add', c: { size: 20 } });
    expect(yardMoveResult({ ...stack(13), to: { block: 'ZZ', slot: 1, row: 1, tier: 1 } }, blocks, null, null)).toMatchObject({ kind: 'skip' });
    expect(yardMoveResult(stack(13, 9), blocks, null, null)).toMatchObject({ kind: 'skip' });
    expect(yardMoveResult(stack(13, 1, 6), blocks, null, null)).toMatchObject({ kind: 'skip' });
  });

  it('unstackLoad: removes the container that is in the yard; nothing when it is not', () => {
    const inYard = placeholderContainer('LOAD1', '4A', { bay: 2, row: 1, tier: 1 });
    const m: YardMove = { act: 'unstackLoad', ctrNo: 'LOAD1', from: { block: '4A', slot: 5, row: 2, tier: 1 }, to: null, equipment: null, at: '' };
    expect(yardMoveResult(m, blocks, null, inYard)).toMatchObject({ kind: 'remove', c: { no: 'LOAD1' } });
    expect(yardMoveResult(m, blocks, null, null)).toMatchObject({ kind: 'skip' });
  });
});
