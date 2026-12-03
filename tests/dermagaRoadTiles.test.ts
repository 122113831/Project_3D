import { describe, expect, it } from 'vitest';
import { buildRoadGraph } from '@/lib/roadGraph';
import { quayFrame } from '@/dermaga/lib/layout';
import { generateRoadTiles, tileFor } from '@/dermaga/lib/roadTiles';
import { route } from '@/dermaga/lib/terminalRoads';
import type { YardBlock } from '@/lib/types';

const blk = (id: string, x: number, z: number): YardBlock =>
  ({ id, originX: x, originZ: z, slots: 20, rows: 6, tiers: 5, rot: 0, slotStep: 2, truckLane: 'L', slotStart: 'L', containers: [] }) as YardBlock;
const blocks = [blk('4A', -60, 20), blk('4B', -60, 75), blk('5A', 140, 20), blk('5B', 140, 75)];
const yard = { minX: -60, maxX: 268, minZ: 20, maxZ: 92.4 };
const q = quayFrame(yard, [{ no: 'B1', from: 0, to: 500 }]);
const plan = generateRoadTiles(blocks, yard, q, q.x(0), q.x(500));

describe('tileFor', () => {
  it('picks the tile kind and rotation for a set of arms', () => {
    expect(tileFor(['E', 'W']).kind).toBe('straight');
    expect(tileFor(['N', 'S']).kind).toBe('straight');
    expect(tileFor(['E', 'S'])).toEqual({ kind: 'corner', ry: 0 });
    expect(tileFor(['N', 'S', 'E']).kind).toBe('tee');
    expect(tileFor(['N', 'S', 'E', 'W']).kind).toBe('cross');
  });
});

describe('generateRoadTiles', () => {
  const g = buildRoadGraph(blocks, plan.roads, plan.equipment, { x: 100, z: 50 });

  it('produces editor road tiles and one gate', () => {
    expect(plan.roads.length).toBeGreaterThan(10);
    expect(plan.equipment).toHaveLength(1);
    expect(g.gates).toHaveLength(1);
    expect(plan.skipped).toEqual([]);
  });

  it('connects the gate to every block aisle in the editor road graph', () => {
    for (const b of blocks) {
      const lane = g.lanes.get(b.id)!;
      const r = route(g, g.nodes[g.gates[0].node], g.nodes[lane[5]]);
      expect(r).not.toBeNull();
    }
  });

  it('connects both quay ends (on the crane lane) to the blocks', () => {
    const quay = g.nodes.filter((p) => Math.abs(p.z - plan.quayLaneZ) < 0.5);
    expect(quay.length).toBeGreaterThanOrEqual(2);
    for (const p of quay) expect(route(g, p, g.nodes[g.lanes.get('5B')![3]])).not.toBeNull();
  });

  it('keeps tiles off the blocks', () => {
    for (const r of plan.roads) for (const b of blocks) {
      const inside = r.x > b.originX + 1 && r.x < b.originX + b.slots * 6.4 - 1 && r.z > b.originZ + 1 && r.z < b.originZ + b.rows * 2.9 - 1;
      expect(inside).toBe(false);
    }
  });
});

import { CycleBuilder, LOAD_BEHIND } from '@/dermaga/lib/portCycle';
import { blockAisle, blockStop } from '@/dermaga/lib/terminalRoads';

describe('truck stop under the RTG', () => {
  const g = buildRoadGraph(blocks, plan.roads, plan.equipment, { x: 100, z: 50 });
  const net = { nodes: g.nodes, adj: g.adj };
  it('stops parallel to the block with the container centred on the bay', () => {
    for (const b of blocks) for (const bay of [2, 9, 15]) {
      const cb = new CycleBuilder(net, g.nodes[g.gates[0].node]);
      const stop = blockStop(b, bay, 40);
      expect(cb.toStop(stop, blockAisle(b, bay, 40), null, { x: 1, z: 0 })).toBe(true);
      cb.wait(10, null, 'rtg');
      const w = cb.legs[cb.legs.length - 1];
      if (w.kind !== 'wait') throw new Error('no wait');
      expect(Math.abs(Math.sin(w.at.ry))).toBeLessThan(0.02); // lurus sejajar sumbu blok
      // Pusat kontainer = traktor − LOAD_BEHIND ke belakang = tepat di bay.
      const cx = w.at.x - Math.cos(w.at.ry) * LOAD_BEHIND;
      const cz = w.at.z + Math.sin(w.at.ry) * LOAD_BEHIND;
      expect(Math.hypot(cx - stop.x, cz - stop.z)).toBeLessThan(0.05);
    }
  });
});

import { isReachable, reachableSet } from '@/dermaga/lib/terminalRoads';

describe('dynamic blocks (new block C + its road)', () => {
  const blockC = blk('C', 360, 20);
  const yard2 = { minX: -60, maxX: 488, minZ: 20, maxZ: 92.4 };
  const q2 = quayFrame(yard2, [{ no: 'B1', from: 0, to: 700 }]);
  const quayEntryOf = (g: ReturnType<typeof buildRoadGraph>, laneZ: number) =>
    g.nodes.filter((p) => Math.abs(p.z - laneZ) < 0.5).sort((a, b) => a.x - b.x)[0];

  it('a new block without road is not reachable; with its road it is, and a truck can stop there', () => {
    // Jalan lama (tanpa C) + blok C baru.
    const old = generateRoadTiles(blocks, yard, q2, q2.x(0), q2.x(700));
    const gOld = buildRoadGraph([...blocks, blockC], old.roads, old.equipment, { x: 200, z: 50 });
    const entryOld = quayEntryOf(gOld, old.quayLaneZ);
    const reachOld = reachableSet(gOld, entryOld);
    expect(isReachable(gOld, reachOld, blockAisle(blockC, 10, 20))).toBe(false);

    // Jalan dibuat ulang termasuk blok C.
    const fresh = generateRoadTiles([...blocks, blockC], yard2, q2, q2.x(0), q2.x(700));
    const g = buildRoadGraph([...blocks, blockC], fresh.roads, fresh.equipment, { x: 200, z: 50 });
    const entry = quayEntryOf(g, fresh.quayLaneZ);
    const reach = reachableSet(g, entry);
    expect(isReachable(g, reach, blockAisle(blockC, 10, 20))).toBe(true);
    const cb = new CycleBuilder({ nodes: g.nodes, adj: g.adj }, entry);
    expect(cb.toStop(blockStop(blockC, 10, 40), blockAisle(blockC, 10, 40), null, { x: 1, z: 0 })).toBe(true);
  });

  it('a failed job is rolled back and the truck keeps its other jobs', () => {
    const g = buildRoadGraph(blocks, plan.roads, plan.equipment, { x: 100, z: 50 });
    const cb = new CycleBuilder({ nodes: g.nodes, adj: g.adj }, g.nodes[g.gates[0].node]);
    expect(cb.attempt((b) => b.toStop(blockStop(blocks[0], 5, 20), blockAisle(blocks[0], 5, 20), null, { x: 1, z: 0 }))).toBe(true);
    const n = cb.legs.length;
    expect(cb.attempt((b) => { b.wait(5, null, 'rtg'); return false; })).toBe(false);
    expect(cb.legs.length).toBe(n);
  });
});
