import { describe, expect, it } from 'vitest';
import { toHubEvents } from '@/lib/hubEvents';

const AT = '2026-12-14T03:00:00.000Z';

describe('toHubEvents', () => {
  it('keeps the old gate format as trip events', () => {
    expect(toHubEvents({ event: 'GATE_IN', ctrNo: 'abcu1234567', flow: 'R' }, AT)).toMatchObject([
      { type: 'trip', e: { kind: 'GATE_IN', ctrNo: 'ABCU1234567' } },
    ]);
  });

  it('routes TOS messages by kind, in order, from one array', () => {
    const r = toHubEvents(
      [
        { act: 'login', data1: { rtgCode: 'RTG21' } },
        { act: 'discharge', statusCode: '00', data1: { itemNo: 'X1', vBay: '1', vRow: '2', vTier: '82', ccCode: 'STS01' } },
        { act: 'stackDisc', data1: { itemNo: 'X1', yBlock: '4A', ySlot: '13', yRow: '4', yTier: '2' } },
      ],
      AT,
    );
    expect(r.map((x) => x.type)).toEqual(['equipment', 'vessel', 'yard']);
  });

  it('TOS shifting becomes the known SHIFT relocation', () => {
    const r = toHubEvents({ act: 'shifting', data1: { itemNo: 'C1', yBlock: '4F', ySlot: '47', yRow: '6', yTier: '2', rtgCode: 'RTG28' } }, AT);
    expect(r).toEqual([
      { type: 'trip', e: { jobNo: '', ctrNo: 'C1', truckNo: '', flow: 'R', kind: 'SHIFT', at: AT, position: { block: '4F', slot: 47, row: 6, tier: 2 }, equipment: 'RTG28' } },
    ]);
  });

  it('TOS acts that are not drawn do not leak into the gate format', () => {
    expect(toHubEvents({ act: 'receiving', data1: { itemNo: 'X1', ctrNo: 'X1' } }, AT)).toEqual([]);
  });
});
