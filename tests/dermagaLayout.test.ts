import { describe, expect, it } from 'vitest';
import {
  DECK_WIDTH,
  FENDER_GAP,
  ROW_PITCH,
  WATER_Y,
  YARD_GAP,
  cargoPlan,
  cranePositions,
  estimateBeam,
  quayFrame,
  robFill,
  rowZ,
  tierY,
  vesselPose,
  yardBounds,
} from '@/dermaga/lib/layout';
import type { BayProfile, OnboardBox } from '@/dermaga/lib/types';

const yard = { minX: 0, maxX: 400, minZ: 100, maxZ: 500 };
const berths = [
  { no: 'BTH3', from: 400, to: 550 },
  { no: 'BTH4', from: 550, to: 760 },
];

describe('quayFrame', () => {
  it('puts the quay on the -Z side of the yard, sea beyond the edge', () => {
    const q = quayFrame(yard, berths);
    expect(q.landZ).toBe(yard.minZ - YARD_GAP);
    expect(q.edgeZ).toBe(q.landZ - DECK_WIDTH);
  });

  it('centres the berth metres on the yard centre, 1 m = 1 world unit', () => {
    const q = quayFrame(yard, berths);
    expect(q.x((400 + 760) / 2)).toBe(200);
    expect(q.x(760) - q.x(400)).toBe(360);
  });

  it('still draws a quay when there are no berth rows (depot)', () => {
    const q = quayFrame(yard, []);
    expect(q.maxM - q.minM).toBeGreaterThanOrEqual(300);
  });
});

describe('yardBounds', () => {
  it('covers an unrotated block exactly', () => {
    const b = yardBounds([{ originX: 10, originZ: 20, slots: 10, rows: 4, rot: 0 }], { teu: 6, row: 3 });
    expect(b).toEqual({ minX: 10, maxX: 70, minZ: 20, maxZ: 32 });
  });

  it('includes rotated corners', () => {
    const b = yardBounds([{ originX: 0, originZ: 0, slots: 10, rows: 2, rot: Math.PI / 2 }], { teu: 6, row: 3 })!;
    // 60 × 6 diputar 90° di pusatnya (30, 3): menjadi 6 × 60.
    expect(b.maxX - b.minX).toBeCloseTo(6);
    expect(b.maxZ - b.minZ).toBeCloseTo(60);
  });

  it('returns null with no blocks', () => {
    expect(yardBounds([], { teu: 6, row: 3 })).toBeNull();
  });
});

describe('vesselPose', () => {
  const q = quayFrame(yard, berths);
  const v = { from: 400, to: 570, loa: 170, beam: 26, draft: 9.5, side: 'S' as const };

  it('lies alongside the fenders, centred on its berth span', () => {
    const p = vesselPose(v, q);
    expect(p.z).toBe(q.edgeZ - FENDER_GAP - 13);
    expect(p.x).toBe(q.x(485));
  });

  it('starboard alongside points the bow +X, port alongside -X', () => {
    expect(vesselPose(v, q).yaw).toBe(0);
    expect(vesselPose({ ...v, side: 'P' }, q).yaw).toBe(Math.PI);
  });

  it('keeps the main deck above water with the given draft', () => {
    const p = vesselPose(v, q);
    expect(p.draft).toBe(9.5);
    expect(p.deckY).toBeGreaterThan(WATER_Y);
  });

  it('caps an implausible draft below the hull depth', () => {
    const p = vesselPose({ ...v, draft: 40 }, q);
    expect(p.draft).toBeLessThan(p.depth);
  });
});

describe('estimateBeam', () => {
  it('uses the widest bay profile when present', () => {
    const bays: BayProfile[] = [{ bay: 1, rowsDeck: 9, rowsHold: 7, tiersDeck: 4, tiersHold: 5 }];
    expect(estimateBeam(170, bays)).toBeCloseTo(9 * ROW_PITCH + 3.4);
  });

  it('falls back to length, clamped', () => {
    expect(estimateBeam(60, [])).toBe(14);
    expect(estimateBeam(400, [])).toBe(32);
  });
});

describe('bay plan geometry', () => {
  it('places a 40ft bay between its two 20ft bays', () => {
    const plan = cargoPlan(170, [{ bay: 1, rowsDeck: 7, rowsHold: 5, tiersDeck: 3, tiersHold: 4 }, { bay: 3, rowsDeck: 7, rowsHold: 5, tiersDeck: 3, tiersHold: 4 }], []);
    expect(plan.bayX(2)).toBeCloseTo((plan.bayX(1) + plan.bayX(3)) / 2);
    expect(plan.bayX(1)).toBeGreaterThan(plan.bayX(3)); // bay 01 paling depan (haluan +X)
  });

  it('puts the deckhouse aft of the last bay', () => {
    const plan = cargoPlan(170, [{ bay: 15, rowsDeck: 7, rowsHold: 5, tiersDeck: 3, tiersHold: 4 }], []);
    expect(plan.houseX + plan.houseLen).toBeLessThanOrEqual(plan.bayX(15) - plan.pitch / 2 + 1e-9);
    expect(plan.houseX).toBeGreaterThan(-85);
  });

  it('maps ISO rows: 00 centre, odd starboard (+Z), even port (-Z)', () => {
    expect(rowZ(0, true)).toBe(0);
    expect(rowZ(1, true)).toBe(ROW_PITCH);
    expect(rowZ(2, true)).toBe(-ROW_PITCH);
    expect(rowZ(1, false)).toBe(ROW_PITCH / 2);
    expect(rowZ(4, false)).toBe(-1.5 * ROW_PITCH);
  });

  it('maps ISO tiers: deck 82+ above the hatch, hold 02+ from the bottom', () => {
    expect(tierY(82, 10)).toBeCloseTo(0.7);
    expect(tierY(84, 10)).toBeCloseTo(0.7 + 2.62);
    expect(tierY(2, 10)).toBe(-10);
  });
});

describe('robFill', () => {
  const bays: BayProfile[] = [
    { bay: 1, rowsDeck: 7, rowsHold: 5, tiersDeck: 4, tiersHold: 4 },
    { bay: 3, rowsDeck: 7, rowsHold: 5, tiersDeck: 4, tiersHold: 4 },
  ];

  it('is deterministic for the same seed', () => {
    expect(robFill(bays, [], true, 42)).toEqual(robFill(bays, [], true, 42));
  });

  it('never fills a slot a real container occupies', () => {
    const real: OnboardBox = { no: 'ABCU1234567', bay: 1, row: 0, tier: 82, size: 20, move: 'DISC', line: 'X', status: 'full', type: 'gp', high: false,
      ctr: { no: 'ABCU1234567', size: 20, type: 'gp', status: 'full', line: 'X', block: '—', bay: -1, row: -1, tier: 0, weightKg: 0, vessel: 'V', inDate: '—', filled: true, damaged: false, reefer: false, dangerous: false, typeCode: 'DRY', isoCode: '' } };
    const rob = robFill(bays, [real], true, 42);
    expect(rob.some((r) => r.bay === 1 && r.row === 0 && r.tier === 82)).toBe(false);
  });

  it('stays within each bay profile', () => {
    for (const r of robFill(bays, [], true, 7)) {
      expect(r.tier).toBeLessThanOrEqual(82 + (4 - 1) * 2);
      expect(Math.abs(rowZ(r.row, true))).toBeLessThanOrEqual(3 * ROW_PITCH);
    }
  });
});

describe('cranePositions', () => {
  it('puts cranes over the vessel they overlap, spread along it', () => {
    const pos = cranePositions(
      [
        { code: 'QC01', from: 400, to: 600 },
        { code: 'QC02', from: 500, to: 750 },
      ],
      [{ from: 400, to: 570 }],
    );
    for (const m of pos.values()) {
      expect(m).toBeGreaterThanOrEqual(400);
      expect(m).toBeLessThanOrEqual(600);
    }
  });

  it('keeps a minimum gap between neighbours', () => {
    const pos = [...cranePositions(
      [
        { code: 'A', from: 100, to: 110 },
        { code: 'B', from: 100, to: 112 },
      ],
      [],
      28,
    ).values()].sort((a, b) => a - b);
    expect(pos[1] - pos[0]).toBeGreaterThanOrEqual(28);
  });

  it('parks idle cranes mid-range', () => {
    expect(cranePositions([{ code: 'Q', from: 700, to: 900 }], []).get('Q')).toBe(800);
  });

  describe('with CORE_ASSIGNED_EQ assignments', () => {
    const cranes = [
      { code: 'QC01', from: 400, to: 600 },
      { code: 'QC02', from: 500, to: 750 },
      { code: 'QC03', from: 650, to: 850 },
    ];
    it('moves an assigned crane to its vessel, even outside its working range', () => {
      const pos = cranePositions(cranes, [
        { from: 100, to: 300, cranes: ['QC02'] },
        { from: 620, to: 800, cranes: [] },
      ]);
      expect(pos.get('QC02')).toBeGreaterThanOrEqual(115);
      expect(pos.get('QC02')).toBeLessThanOrEqual(285);
    });
    it('leaves unassigned cranes idle mid-range instead of snapping them to a vessel', () => {
      const pos = cranePositions(cranes, [{ from: 620, to: 800, cranes: ['QC01'] }]);
      expect(pos.get('QC03')).toBe(750);
    });
    it('prefers the vessel where the crane still has jobs when it is assigned to several', () => {
      const pos = cranePositions(cranes, [
        { from: 100, to: 300, cranes: ['QC01'], jobs: [] },
        { from: 620, to: 800, cranes: ['QC01'], jobs: [{ cc: 'QC01' }] },
      ]);
      expect(pos.get('QC01')).toBeGreaterThan(620);
    });
  });
});

