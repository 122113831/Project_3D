import { describe, expect, it } from 'vitest';
import { partnersOf, planItem, queueItem } from '@/lib/equipmentWork';

const row = {
  CTR_NO: 'TGBU1234567',
  ROLE: 'CC',
  V_BAY: '06',
  V_ROW: '02',
  V_TIER: '84',
  PLAN_CODE: '55',
  PLAN_LABEL: 'UNSTACK LOAD',
  MV: 'LOAD',
  CTR_SIZE: 20,
  Y_BLOCK: '4A',
  Y_SLOT: '01',
  Y_ROW: '06',
  Y_TIER: '3',
  VES_ID: 'IGRA0053',
  JOB_SEQ: 7,
  DONE_AT: null,
};

describe('planItem (CORE_ASSIGNED_PLAN_CTR row → panel item)', () => {
  it('keeps the plan column that named the equipment', () => {
    expect(planItem(row).role).toBe('CC');
    expect(planItem({ ...row, ROLE: 'RTG' }).role).toBe('RTG');
    expect(planItem({ ...row, ROLE: 'TRK' }).role).toBe('TRK');
  });

  it('builds yard and vessel positions, or null when the first part is empty', () => {
    expect(planItem(row).yardPos).toBe('4A-01-06-3');
    expect(planItem(row).vesselPos).toBe('06-02-84');
    expect(planItem({ ...row, Y_BLOCK: null }).yardPos).toBeNull();
    expect(planItem({ ...row, V_BAY: null }).vesselPos).toBeNull();
  });

  it('marks an item done only when PRODUCTION_OPERATOR_NEW has a move', () => {
    expect(planItem(row).doneAt).toBeNull();
    expect(planItem({ ...row, DONE_AT: new Date('2024-12-04T06:38:58Z') }).doneAt).toBe('2024-12-04T06:38:58.000Z');
  });
});

describe('planItem plan code', () => {
  it('carries the MASTER_INTERN_STATUS meaning, or null when the code is not listed', () => {
    expect(planItem(row)).toMatchObject({ planCode: '55', planLabel: 'UNSTACK LOAD', move: 'LOAD', size: 20 });
    expect(planItem({ ...row, PLAN_CODE: '57', PLAN_LABEL: null }).planLabel).toBeNull();
  });
});

describe('queueItem (CORE_ASSIGNED_EQ_WQ row)', () => {
  it('joins the bays and keeps the counts', () => {
    const q = queueItem({ VES_ID: 'IGRA0053', BAY1: '05', BAY2: '06', JOINSLOT: '07', DISC_LOAD: 'L', DECK: 'U', COUNT_WQ: 9, DONE_WQ: 3, LEFT_WQ: 6, WORK_SEQ: 3 });
    expect(q).toEqual({ vesId: 'IGRA0053', bays: '05/06/07', kind: 'L', deck: 'U', count: 9, done: 3, left: 6, seq: 3 });
    expect(queueItem({ VES_ID: 'X', BAY1: '01', BAY2: null, JOINSLOT: null, COUNT_WQ: 4 }).bays).toBe('01');
  });
});

describe('partnersOf (CORE_ASSIGNED_CC_HT rows)', () => {
  const rows = [
    { CC_CODE: 'QC01', TRK_CODE: 'ITV69' },
    { CC_CODE: 'QC01', TRK_CODE: 'ITV68' },
    { CC_CODE: 'QC02', TRK_CODE: 'ITV69' },
  ];
  it('returns the trucks of a crane', () => expect(partnersOf('QC01', rows)).toEqual(['ITV68', 'ITV69']));
  it('returns the cranes of a truck', () => expect(partnersOf('ITV69', rows)).toEqual(['QC01', 'QC02']));
});
