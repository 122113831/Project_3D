import { beforeEach, describe, expect, it } from 'vitest';
import { useStsLive, type StsJob } from '@/dermaga/store/useStsLive';
import type { DermagaData, OnboardBox } from '@/dermaga/lib/types';
import { recallContainer } from '@/lib/liveBus';
import { placeholderContainer } from '@/lib/replayGuess';
import type { VesselMove } from '@/lib/tosMessage';

const ctr = (no: string) => placeholderContainer(no, '—', { bay: 0, row: 0, tier: 1 });
const job = (id: string, act: VesselMove['act'], no: string, ship: VesselMove['ship'], shipFrom: VesselMove['shipFrom'] = null): StsJob => ({
  id,
  crane: 'QC01',
  vesselId: 'V1',
  move: { act, ctrNo: no, itemKey: null, vesId: 'V1', crane: 'QC01', ship, shipFrom, yard: null, at: '' },
  ctr: ctr(no),
  size: 20,
  high: false,
});
const data = (onboard: Pick<OnboardBox, 'no' | 'bay' | 'row' | 'tier'>[]) =>
  ({ vessels: [{ id: 'V1', onboard }] }) as unknown as DermagaData;

beforeEach(() => useStsLive.setState({ queue: {}, gone: [], added: {}, note: null }));

describe('useStsLive', () => {
  it('queues per crane; finish only removes the job in progress', () => {
    const s = useStsLive.getState();
    s.enqueue(job('a', 'discharge', 'A', { bay: 1, row: 1, tier: 82 }));
    s.enqueue(job('b', 'discharge', 'B', { bay: 1, row: 2, tier: 82 }));
    s.enqueue(job('a', 'discharge', 'A', { bay: 1, row: 1, tier: 82 }));
    expect(useStsLive.getState().queue.QC01.map((j) => j.id)).toEqual(['a', 'b']);
    s.finish('QC01', 'b');
    expect(useStsLive.getState().queue.QC01).toHaveLength(2);
    s.finish('QC01', 'a');
    expect(useStsLive.getState().queue.QC01.map((j) => j.id)).toEqual(['b']);
  });

  it('discharge: the slot empties on pick and the container is kept for stackDisc', () => {
    const j = job('a', 'discharge', 'DISC0000001', { bay: 1, row: 1, tier: 82 });
    useStsLive.getState().picked(j);
    useStsLive.getState().dropped(j);
    expect(useStsLive.getState().gone).toEqual(['DISC0000001@1/1/82']);
    expect(useStsLive.getState().added).toEqual({});
    expect(recallContainer('DISC0000001')?.no).toBe('DISC0000001');
  });

  it('load: appears on the ship on drop; pruned once the database shows it there', () => {
    const j = job('a', 'load', 'LOAD1', { bay: 3, row: 2, tier: 84 });
    useStsLive.getState().picked(j);
    expect(useStsLive.getState().gone).toEqual([]);
    useStsLive.getState().dropped(j);
    expect(useStsLive.getState().added.V1.map((o) => `${o.no}@${o.bay}/${o.row}/${o.tier}`)).toEqual(['LOAD1@3/2/84']);
    useStsLive.getState().prune(data([]));
    expect(useStsLive.getState().added.V1).toHaveLength(1);
    useStsLive.getState().prune(data([{ no: 'LOAD1', bay: 3, row: 2, tier: 84 }]));
    expect(useStsLive.getState().added).toEqual({});
  });

  it('prune keeps a picked slot hidden while the database still shows it there', () => {
    const j = job('a', 'discharge', 'A', { bay: 1, row: 1, tier: 82 });
    useStsLive.getState().picked(j);
    useStsLive.getState().prune(data([{ no: 'A', bay: 1, row: 1, tier: 82 }]));
    expect(useStsLive.getState().gone).toHaveLength(1);
    useStsLive.getState().prune(data([]));
    expect(useStsLive.getState().gone).toHaveLength(0);
  });

  it('shiftingVessel: old slot hidden, new slot shown, consistent after the database catches up', () => {
    const j = job('a', 'shiftingVessel', 'S', { bay: 5, row: 2, tier: 84 }, { bay: 1, row: 1, tier: 82 });
    useStsLive.getState().picked(j);
    useStsLive.getState().dropped(j);
    expect(useStsLive.getState().gone).toEqual(['S@1/1/82']);
    expect(useStsLive.getState().added.V1[0]).toMatchObject({ bay: 5, row: 2, tier: 84 });
    useStsLive.getState().prune(data([{ no: 'S', bay: 5, row: 2, tier: 84 }]));
    expect(useStsLive.getState()).toMatchObject({ gone: [], added: {} });
  });
});
