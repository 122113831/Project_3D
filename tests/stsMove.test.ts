import { describe, expect, it } from 'vitest';
import { applyLive, hasCenterRow, resolveSts, sampleSts, shipSlotLocal, stsPlan, type StsPose } from '@/dermaga/lib/stsMove';
import { shipFit } from '@/dermaga/lib/shipFit';
import type { OnboardBox, Vessel } from '@/dermaga/lib/types';
import { placeholderContainer } from '@/lib/replayGuess';

const box = (no: string, bay: number, row: number, tier: number, size: 20 | 40 = 20, high = false): OnboardBox => ({
  no, bay, row, tier, size, move: 'DISC', line: 'X', status: 'full', type: 'gp', high,
  ctr: placeholderContainer(no, '—', { bay: 0, row: 0, tier: 1 }),
});

const vessel = (onboard: OnboardBox[], id = 'V1'): Vessel =>
  ({ id, code: id, name: id, loa: 200, beam: 32, draft: 10, bays: [{ bay: 1, rowsDeck: 6, rowsHold: 6, tiersDeck: 5, tiersHold: 6 }], onboard } as unknown as Vessel);

describe('shipSlotLocal', () => {
  const v = vessel([box('A', 1, 1, 82), box('B', 1, 1, 84, 20, true)]);
  const fit = shipFit(v.loa, v.beam, v.draft, 1);

  it('deck tier sits on the real heights of the tiers below; top = base + height', () => {
    const t82 = shipSlotLocal(v, fit, { bay: 1, row: 1, tier: 82 }, 20, false)!;
    const t84 = shipSlotLocal(v, fit, { bay: 1, row: 1, tier: 84 }, 20, true)!;
    expect(t84.x).toBeCloseTo(t82.x);
    expect(t84.z).toBeCloseTo(t82.z);
    // 82 standar (2,59) di bawah 84 → alas 84 = alas 82 + 2,59 + sambungan.
    expect(t84.top - 2.9).toBeCloseTo(t82.top + 0.01, 2);
  });

  it('hold tiers reach down into the hatch; bays outside the ship are null', () => {
    const hold = shipSlotLocal(v, fit, { bay: 1, row: 1, tier: 6 }, 20, false)!;
    expect(hold.top).toBeLessThan(shipSlotLocal(v, fit, { bay: 1, row: 1, tier: 82 }, 20, false)!.top);
    expect(shipSlotLocal(v, fit, { bay: 999, row: 1, tier: 82 }, 20, false)).toBeNull();
  });

  it('centre row detection', () => {
    expect(hasCenterRow(vessel([box('A', 1, 0, 82)]))).toBe(true);
  });
});

describe('stsPlan + sampleSts', () => {
  const start: StsPose = { gx: 0, tz: 0, sy: 40, carry: false };
  const geo = { high: 40, truckZ: 10, truckY: 4 };
  const ship = { gx: 20, tz: -30, sy: 12 };

  it('discharge: travel to the bay, pick on the ship, drop on the truck lane, raise', () => {
    const segs = stsPlan('discharge', start, geo, ship);
    const total = segs.reduce((s, x) => s + x.dur, 0);
    const pick = sampleSts(start, segs, segs[0].dur + segs[1].dur);
    expect(pick.pose).toMatchObject({ gx: 20, tz: -30, sy: 12 });
    expect(pick.fired).toEqual(['pick']);
    const mid = sampleSts(start, segs, segs[0].dur + segs[1].dur + segs[2].dur + 0.01);
    expect(mid.pose.carry).toBe(true);
    const end = sampleSts(start, segs, total + 5);
    expect(end.done).toBe(true);
    expect(end.fired).toEqual(['pick', 'drop']);
    expect(end.pose).toMatchObject({ gx: 20, tz: 10, sy: 40, carry: false });
  });

  it('load: pick on the truck lane, drop on the ship', () => {
    const segs = stsPlan('load', start, geo, ship);
    const end = sampleSts(start, segs, 1e6);
    expect(end.fired).toEqual(['pick', 'drop']);
    expect(end.pose).toMatchObject({ gx: 20, tz: -30, sy: 40 });
    // Saat turun di kapal kontainer masih tergantung.
    const t = segs.slice(0, 4).reduce((s, x) => s + x.dur, 0) + segs[4].dur / 2;
    expect(sampleSts(start, segs, t).pose.carry).toBe(true);
  });

  it('shiftingVessel: pick at the old bay, travel carrying, drop at the new bay', () => {
    const from = { gx: 5, tz: -25, sy: 15 };
    const segs = stsPlan('shiftingVessel', start, geo, ship, from);
    const pick = sampleSts(start, segs, segs[0].dur + segs[1].dur);
    expect(pick.pose).toMatchObject({ gx: 5, sy: 15 });
    expect(sampleSts(start, segs, 1e6).pose).toMatchObject({ gx: 20, tz: -30 });
  });

  it('positions move smoothly (no jumps) and durations are bounded', () => {
    const segs = stsPlan('discharge', start, geo, ship);
    const total = segs.reduce((s, x) => s + x.dur, 0);
    expect(total).toBeGreaterThan(15);
    expect(total).toBeLessThan(90);
    let prev = sampleSts(start, segs, 0).pose;
    for (let t = 0.1; t < total; t += 0.1) {
      const p = sampleSts(start, segs, t).pose;
      expect(Math.abs(p.gx - prev.gx) + Math.abs(p.tz - prev.tz) + Math.abs(p.sy - prev.sy)).toBeLessThan(2);
      prev = p;
    }
  });

  it('speed factor shortens the plan', () => {
    const a = stsPlan('discharge', start, geo, ship).reduce((s, x) => s + x.dur, 0);
    const b = stsPlan('discharge', start, geo, ship, undefined, 3).reduce((s, x) => s + x.dur, 0);
    expect(b).toBeCloseTo(a / 3);
  });
});

describe('applyLive (isi kapal sebelum database menyusul)', () => {
  it('removes discharged boxes and adds loaded ones, once', () => {
    const v = vessel([box('A', 1, 1, 82), box('B', 1, 2, 82)]);
    const out = applyLive(v, new Set(['A@1/1/82']), [box('C', 1, 3, 82), box('B', 1, 2, 82)]);
    expect(out.onboard.map((o) => o.no).sort()).toEqual(['B', 'C']);
  });

  it('shiftingVessel: the same number leaves its old slot and appears at the new one', () => {
    const v = vessel([box('A', 1, 1, 82)]);
    const out = applyLive(v, new Set(['A@1/1/82']), [box('A', 5, 2, 84)]);
    expect(out.onboard.map((o) => `${o.no}@${o.bay}/${o.row}/${o.tier}`)).toEqual(['A@5/2/84']);
  });

  it('returns the same object when nothing changes (no rebuild)', () => {
    const v = vessel([box('A', 1, 1, 82)]);
    expect(applyLive(v, new Set(), [])).toBe(v);
  });
});

describe('resolveSts', () => {
  const move = (over: Partial<import('@/lib/tosMessage').VesselMove> = {}) => ({
    act: 'discharge' as const, ctrNo: 'A', itemKey: null, vesId: 'V1', crane: 'QC02',
    ship: { bay: 1, row: 1, tier: 82 }, shipFrom: null, yard: null, at: '', ...over,
  });
  const v1 = { ...vessel([box('A', 1, 1, 82, 40, true)]), from: 100, to: 300, cranes: ['QC03'] } as unknown as Vessel;
  const data = { cranes: [{ code: 'QC01', from: 0, to: 120 }, { code: 'QC02', from: 100, to: 250 }, { code: 'QC03', from: 150, to: 300 }], vessels: [v1] };

  it('uses ccCode when that crane exists, data from the ship', () => {
    const r = resolveSts(move(), data, () => null);
    expect(r).toMatchObject({ crane: 'QC02', size: 40, high: true });
  });

  it('unknown crane code: the crane assigned to the vessel; unknown container: recalled or placeholder', () => {
    const r = resolveSts(move({ crane: 'STS99', ctrNo: 'NEW1' }), data, (no) => (no === 'NEW1' ? { ...placeholderContainer('NEW1', '4A', { bay: 0, row: 0, tier: 1 }), size: 40 } : null));
    expect(r).toMatchObject({ crane: 'QC03', size: 40 });
    expect(resolveSts(move({ crane: null, ctrNo: 'NEW2' }), data, () => null)).toMatchObject({ crane: 'QC03', size: 20 });
  });

  it('reasons when it cannot be drawn', () => {
    expect(resolveSts(move({ vesId: 'NOPE', ctrNo: 'X' }), data, () => null)).toMatch(/not at berth/);
    expect(resolveSts(move({ ship: null }), data, () => null)).toMatch(/no vessel bay/);
    expect(resolveSts(move({ act: 'shiftingVessel' }), data, () => null)).toMatch(/no previous/);
  });
});
