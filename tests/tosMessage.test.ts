import { describe, expect, it } from 'vitest';
import { normCode, parseTos } from '@/lib/tosMessage';

const AT = '2026-12-14T03:00:00.000Z';
const msg = (act: string, data1: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  statusCode: '00',
  act,
  message: 'Success',
  data1,
  data2: null,
  ...extra,
});

describe('status alat', () => {
  it('login: active, with operator, code trimmed and normalized', () => {
    const r = parseTos(msg('login', { rtgCode: 'rtg 21 ', tallyId: '6009 ' }), AT);
    expect(r).toEqual({
      type: 'equipment',
      e: { code: 'RTG21', kind: 'rtg', state: 'active', operator: '6009', act: 'login', at: AT },
    });
  });

  it('standby, stop standby and logout', () => {
    expect(parseTos(msg('startStandby', { ccCode: 'STS01' }), AT)).toMatchObject({ e: { code: 'STS01', kind: 'crane', state: 'standby' } });
    expect(parseTos(msg('stopStandby', { trkCode: 'ITV68' }), AT)).toMatchObject({ e: { code: 'ITV68', kind: 'truck', state: 'active' } });
    expect(parseTos(msg('logout', { rtgCode: 'RTG21', tallyId: '6009' }), AT)).toMatchObject({ e: { state: 'logout', operator: null } });
  });

  it('a status without any equipment code is ignored', () => {
    expect(parseTos(msg('login', { tallyId: '6009' }), AT)).toBeNull();
  });
});

describe('operasi kapal', () => {
  it('discharge: from the ship bay to the yard slot, by the crane in ccCode', () => {
    const r = parseTos(
      msg('discharge', {
        itemKey: 10400001, itemNo: 'TEST001 ', vesId: 'VESSEL001', vBay: '001', vRow: '02', vTier: '82',
        yBlock: 'A1   ', ySlot: '05 ', yRow: '03 ', yTier: '02 ', rtgCode: 'RTG01', trkCode: 'TRK01', ccCode: 'STS01',
      }),
      AT,
    );
    expect(r).toEqual({
      type: 'vessel',
      m: {
        act: 'discharge',
        ctrNo: 'TEST001',
        itemKey: 10400001,
        vesId: 'VESSEL001',
        crane: 'STS01',
        ship: { bay: 1, row: 2, tier: 82 },
        shipFrom: null,
        yard: { block: 'A1', slot: 5, row: 3, tier: 2 },
        at: AT,
      },
    });
  });

  it('load: from the previous yard slot to the ship bay', () => {
    const r = parseTos(
      msg('load', {
        itemNo: 'TEST002', vesId: 'VESSEL001', prevYBlock: 'B2   ', prevYSlot: '10 ', prevYRow: '04 ', prevYTier: '03 ',
        vBay: '003', vRow: '04', vTier: '84', ccCode: 'STS02',
      }),
      AT,
    );
    expect(r).toMatchObject({ type: 'vessel', m: { act: 'load', ship: { bay: 3, row: 4, tier: 84 }, yard: { block: 'B2', slot: 10, row: 4, tier: 3 } } });
  });

  it('shiftingVessel: bay to bay on the same ship', () => {
    const r = parseTos(msg('shiftingVessel', { itemNo: 'X1', vesId: 'V', prevVBay: '5', prevVRow: '1', prevVTier: '84', vBay: '7', vRow: '2', vTier: '86', ccCode: 'STS01' }), AT);
    expect(r).toMatchObject({ m: { act: 'shiftingVessel', shipFrom: { bay: 5, row: 1, tier: 84 }, ship: { bay: 7, row: 2, tier: 86 }, yard: null } });
  });
});

describe('lapangan', () => {
  it('stackDisc: stacked at the yard slot', () => {
    expect(parseTos(msg('stackDisc', { itemNo: 'TEST001', yBlock: '4A', ySlot: '13', yRow: '4', yTier: '2', rtgCode: 'RTG21' }), AT)).toEqual({
      type: 'yard',
      m: { act: 'stackDisc', ctrNo: 'TEST001', from: null, to: { block: '4A', slot: 13, row: 4, tier: 2 }, equipment: 'RTG21', at: AT },
    });
  });

  it('unstackLoad: lifted from the previous slot', () => {
    expect(parseTos(msg('unstackLoad', { itemNo: 'TEST002', prevYBlock: '4F', prevYSlot: '45', prevYRow: '6', prevYTier: '1', rtgCode: 'RTG28' }), AT)).toMatchObject({
      m: { act: 'unstackLoad', from: { block: '4F', slot: 45, row: 6, tier: 1 }, to: null },
    });
  });

  it('shifting: from the previous slot to the new one', () => {
    expect(parseTos(msg('shifting', { itemNo: 'C1', prevYBlock: '4F', prevYSlot: '45', prevYRow: '6', prevYTier: '1', yBlock: '4F', ySlot: '47', yRow: '6', yTier: '2' }), AT)).toMatchObject({
      m: { act: 'shifting', from: { slot: 45 }, to: { slot: 47, tier: 2 } },
    });
  });
});

describe('pesan yang ditolak', () => {
  it('not TOS, failed status code, unknown act, or no container number', () => {
    expect(parseTos({ event: 'GATE_IN', ctrNo: 'ABC' }, AT)).toBeNull();
    expect(parseTos(msg('discharge', { itemNo: 'X', vBay: '1', vRow: '1', vTier: '82' }, { statusCode: '99' }), AT)).toBeNull();
    expect(parseTos(msg('somethingElse', { itemNo: 'X' }), AT)).toBeNull();
    expect(parseTos(msg('discharge', { vBay: '1' }), AT)).toBeNull();
    expect(parseTos('not an object', AT)).toBeNull();
  });

  it('accepts `data` instead of `data1`', () => {
    expect(parseTos({ act: 'login', data: { ccCode: 'QC01' } }, AT)).toMatchObject({ e: { code: 'QC01' } });
  });
});

describe('normCode', () => {
  it('uppercases and strips spaces', () => {
    expect(normCode(' rtg 21 ')).toBe('RTG21');
    expect(normCode(null)).toBe('');
  });
});
