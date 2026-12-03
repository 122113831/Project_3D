import { describe, expect, it } from 'vitest';
import { quayFrame } from '@/dermaga/lib/layout';
import { blockStop, buildTerminalNet, route } from '@/dermaga/lib/terminalRoads';

// Dua kolom blok seperti terminal dev (4x kiri, 5x kanan), dermaga di -Z.
const blk = (id: string, x: number, z: number) => ({ id, originX: x, originZ: z, slots: 20, rows: 6, rot: 0, truckLane: 'L' as const });
const blocks = [blk('4A', -60, 20), blk('4B', -60, 60), blk('5A', 140, 20), blk('5B', 140, 60)];
const yard = { minX: -60, maxX: 268, minZ: 20, maxZ: 77.4 };
const q = quayFrame(yard, [{ no: 'B1', from: 0, to: 500 }]);
const net = buildTerminalNet(blocks, yard, q, q.x(0), q.x(500));
const len = (pts: { x: number; z: number }[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.z - pts[i].z), 0);

describe('buildTerminalNet', () => {
  it('connects the gate to every block service lane', () => {
    for (const b of blocks) {
      const r = route(net, net.nodes[net.gate.inside], blockStop(b, 5, 20));
      expect(r).not.toBeNull();
      expect(len(r!)).toBeLessThan(800);
    }
  });

  it('connects every block to the quay lane under the cranes', () => {
    for (const b of blocks) {
      const r = route(net, blockStop(b, 5, 40), { x: q.x(250), z: net.quayLaneZ });
      expect(r).not.toBeNull();
      expect(r![r!.length - 1].z).toBeCloseTo(net.quayLaneZ);
    }
  });

  it('puts the gate on the landward side and the quay lane between the crane rails', () => {
    expect(net.gate.z).toBeGreaterThan(yard.maxZ);
    expect(net.quayLaneZ).toBeGreaterThan(q.edgeZ + 3);
    expect(net.quayLaneZ).toBeLessThan(q.edgeZ + 3 + 30.5);
  });
});

describe('blockStop', () => {
  it('stops beside the block on its truck-lane side, at the slot', () => {
    const b = blk('X', 0, 0);
    const s = blockStop(b, 0, 20);
    expect(s.z).toBeGreaterThan(6 * 2.9); // di sisi +Z (truckLane L), di luar blok
    expect(s.x).toBeCloseTo(3.2, 0); // pusat slot pertama
  });
});

import { CycleBuilder, poseAt, WAIT_RTG, WAIT_STS } from '@/dermaga/lib/portCycle';

describe('port truck cycle', () => {
  const quay = { x: q.x(250), z: net.quayLaneZ };
  const stop = blockStop(blocks[0], 5, 40);
  const box = { no: 'ABCU1234567', color: '#ccc', size: 40 as const };
  const b = new CycleBuilder(net, quay);
  // Muat: dermaga → blok (kosong), RTG naik, → dermaga (bermuatan), STS turun.
  expect(b.drive(stop, null)).toBe(true);
  b.wait(WAIT_RTG, box, 'rtg');
  expect(b.drive(quay, box)).toBe(true);
  b.wait(WAIT_STS, null, 'sts');
  const cycle = b.build()!;

  it('loops: the truck is back at the quay where it started', () => {
    const start = poseAt(cycle, 0);
    const end = poseAt(cycle, cycle.total - 0.01);
    expect(Math.hypot(start.x - end.x, start.z - end.z)).toBeLessThan(1);
  });

  it('is empty on the way to the block and loaded on the way back', () => {
    const goDur = cycle.legs[0].dur;
    expect(poseAt(cycle, goDur / 2).load).toBeNull();
    expect(poseAt(cycle, goDur + WAIT_RTG + 1).load?.no).toBe('ABCU1234567');
  });

  it('waits at the block stop while the RTG works', () => {
    const p = poseAt(cycle, cycle.legs[0].dur + WAIT_RTG / 2);
    expect(Math.hypot(p.x - stop.x, p.z - stop.z)).toBeLessThan(0.5);
  });

  it('wraps time and accepts a phase offset', () => {
    expect(poseAt(cycle, 5, cycle.total)).toEqual(poseAt(cycle, 5));
  });
});

import { blockedBy, FOLLOW, newSimTruck, stepSim } from '@/dermaga/lib/portCycle';

describe('one-way quay', () => {
  it('has its entry west of its exit and no graph edges along the quay lane', () => {
    expect(net.quayEntry.x).toBeLessThan(net.quayExit.x);
    const onLane = net.nodes.map((n, i) => (Math.abs(n.z - net.quayLaneZ) < 0.5 ? i : -1)).filter((i) => i >= 0);
    for (const i of onLane) for (const e of net.adj[i]) expect(Math.abs(net.nodes[e.to].z - net.quayLaneZ)).toBeGreaterThan(0.5);
  });

  it('drives the quay lane eastward only (in at the west end, out at the east end)', () => {
    const b = new CycleBuilder(net, { x: net.quayEntry.x, z: net.bottomZ });
    b.quayIn({ x: q.x(250), z: net.quayLaneZ }, null);
    b.wait(WAIT_STS, null, 'sts');
    b.quayOut(null);
    for (const leg of b.legs) {
      if (leg.kind !== 'drive') continue;
      const pts = leg.route.pts;
      const onQuay = pts.every((p) => Math.abs(p.z - net.quayLaneZ) < 0.5);
      if (onQuay) expect(pts[pts.length - 1].x).toBeGreaterThan(pts[0].x);
    }
  });
});

describe('queue simulation', () => {
  const stop = blockStop(blocks[0], 5, 40);
  const b = new CycleBuilder(net, { x: net.quayEntry.x, z: net.bottomZ });
  b.drive(stop, null);
  b.wait(WAIT_RTG, null, 'rtg');
  b.drive({ x: net.quayEntry.x, z: net.bottomZ }, null);
  const cycle = b.build()!;

  it('spawns trucks one after another and keeps the following distance', () => {
    const list = [newSimTruck(cycle, 0), newSimTruck(cycle, 0), newSimTruck(cycle, 0)];
    let minGap = Infinity;
    for (let t = 0; t < 400; t += 0.05) {
      stepSim(list, 0.05, t);
      const act = list.filter((x) => x.active);
      for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
        const a = act[i], c = act[j];
        if (Math.cos(a.ry - c.ry) > 0.9) minGap = Math.min(minGap, Math.hypot(a.x - c.x, a.z - c.z));
      }
    }
    expect(list.every((x) => x.active)).toBe(true);
    expect(minGap).toBeGreaterThan(FOLLOW * 0.6);
  });

  it('a truck queues behind one being served', () => {
    const a = newSimTruck(cycle, 0), c = newSimTruck(cycle, 0);
    a.active = c.active = true;
    a.leg = 1; // menunggu RTG
    a.x = stop.x; a.z = stop.z; a.ry = 0;
    c.x = stop.x - 10; c.z = stop.z; c.ry = 0;
    expect(blockedBy(c, a)).toBe(true);
  });
});

import { driveRoute } from '@/dermaga/lib/portCycle';
import { noBacktrack } from '@/dermaga/lib/terminalRoads';

describe('no U-turns / spins', () => {
  const maxTurn = (pts: { x: number; z: number }[]) => {
    let worst = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const u = Math.atan2(b.z - a.z, b.x - a.x), v = Math.atan2(c.z - b.z, c.x - b.x);
      let d = Math.abs(v - u);
      if (d > Math.PI) d = 2 * Math.PI - d;
      worst = Math.max(worst, d);
    }
    return (worst * 180) / Math.PI;
  };

  it('removes back-and-forth points', () => {
    expect(noBacktrack([{ x: 0, z: 0 }, { x: -5, z: 0 }, { x: 10, z: 0 }])).toEqual([{ x: 0, z: 0 }, { x: 10, z: 0 }]);
  });

  it('routes between every block stop and the quay never turn back on themselves', () => {
    for (const b of blocks) for (const bay of [0, 5, 12]) {
      const stop = blockStop(b, bay, 20);
      for (const [from, to] of [[net.quayEntry, stop], [stop, net.quayExit], [net.nodes[net.gate.inside], stop]] as const) {
        const r = driveRoute(net, from, to);
        expect(r).not.toBeNull();
        expect(maxTurn(r!.pts)).toBeLessThan(100);
      }
    }
  });

  it('leaves a block stop forward along the heading of arrival', () => {
    const stop = blockStop(blocks[0], 5, 20);
    const r = driveRoute(net, stop, net.quayExit, 0)!; // tiba menghadap +X
    expect(r.pts[1].x).toBeGreaterThan(stop.x);
  });
});
