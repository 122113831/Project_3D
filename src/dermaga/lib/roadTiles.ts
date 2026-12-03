import { LANE, PITCH, ROAD, ROAD_ARMS, type RoadKind } from '@/lib/constants';
import type { LayoutEquipment, LayoutRoad } from '@/lib/layout';
import { laneSide } from '@/lib/yard';
import { RAIL_SEA_OFFSET, type QuayFrame, type YardBounds } from './layout';

/**
 * Generator UBIN JALAN EDITOR untuk terminal — fungsi murni (diuji).
 *
 * Menghasilkan LayoutRoad (straight / corner / tee / cross, sama dengan yang
 * dipasang manual di editor) dan satu LayoutEquipment gate. Hasilnya
 * dimasukkan ke tata letak editor, bisa digeser/diubah/dihapus di editor, dan
 * disimpan lewat Save editor seperti biasa. Truk lapangan maupun truk dermaga
 * lalu merutekan lewat graf jalan editor (buildRoadGraph).
 *
 *   gate ─ jalan atas ─┬───────┬─  (sisi darat, +Z)
 *                      │ jalan tegak kiri/kanan tiap kolom blok
 *       lorong blok ───┤ (simpang T di badan jalan tegak)
 *                      │
 *   ┌─ jalan bawah ────┴───────┴──┐ (sisi dermaga, -Z)
 *   │ masuk                keluar │ ke lajur bawah crane (satu arah, barat → timur)
 */
const TILE = ROAD.tile;
const HALF = TILE / 2;
/** Jarak sumbu jalan tegak dari ujung blok terluar kolomnya. */
const SPINE_GAP = 14;
/** Jarak sumbu jalan atas/bawah dari tepi lapangan. */
const EDGE_GAP = 14;
/** Panjang jalan gate dari jalan atas. */
const GATE_ROAD = 36;
/** Garis tengah jalan lorong blok dari tepi blok (sama dengan buildRoadGraph). */
const AISLE_MID = (LANE.road.from + LANE.road.to) / 2;

type Blk = { id: string; originX: number; originZ: number; slots: number; rows: number; rot?: number; truckLane?: 'L' | 'R' };
type Dir = 'E' | 'W' | 'N' | 'S';
const ARM: Record<Dir, [number, number]> = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] };

/** Konvensi makeRotationY (sama dengan roadGraph/roadSnap). */
const rot = (dx: number, dz: number, ry: number): [number, number] => [dx * Math.cos(ry) + dz * Math.sin(ry), -dx * Math.sin(ry) + dz * Math.cos(ry)];

/** Jenis ubin & sudutnya untuk sekumpulan lengan (arah dunia). */
export function tileFor(arms: readonly Dir[]): { kind: RoadKind; ry: number } {
  const want = new Set(arms);
  const kind: RoadKind =
    want.size >= 4 ? 'cross' : want.size === 3 ? 'tee' : (want.has('E') && want.has('W')) || (want.has('N') && want.has('S')) ? 'straight' : 'corner';
  for (const ry of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
    const got = ROAD_ARMS[kind].map((d) => {
      const [x, z] = rot(ARM[d][0], ARM[d][1], ry);
      return (Math.abs(x) > 0.5 ? (x > 0 ? 'E' : 'W') : z > 0 ? 'S' : 'N') as Dir;
    });
    if (got.length === want.size && got.every((d) => want.has(d))) return { kind, ry: Math.round(ry * 1e6) / 1e6 };
  }
  return { kind, ry: 0 };
}

export type TerminalRoadPlan = {
  roads: LayoutRoad[];
  equipment: LayoutEquipment[];
  quayLaneZ: number;
  entryX: number;
  exitX: number;
  /** Lorong blok yang tidak bisa disambung (terlalu rapat dengan simpang lain). */
  skipped: string[];
};

export function generateRoadTiles(blocks: readonly Blk[], yard: YardBounds, q: QuayFrame, quayX0: number, quayX1: number): TerminalRoadPlan {
  let n = 0;
  const id = () => `dermaga-road-${++n}`;
  const roads: LayoutRoad[] = [];
  const skipped: string[] = [];
  const junction = (x: number, z: number, arms: Dir[]) => {
    const t = tileFor(arms);
    roads.push({ id: id(), kind: t.kind, x, z, ry: t.ry });
  };
  /** Jalan lurus di antara dua simpang (pusat ke pusat), dipotong setengah ubin di tiap ujung. */
  const straight = (a: { x: number; z: number }, b: { x: number; z: number }, cutA = HALF, cutB = HALF) => {
    const dx = b.x - a.x, dz = b.z - a.z;
    const d = Math.hypot(dx, dz);
    const len = d - cutA - cutB;
    if (len < 0.4) return;
    const ux = dx / d, uz = dz / d;
    const s = cutA + len / 2;
    roads.push({ id: id(), kind: 'straight', x: a.x + ux * s, z: a.z + uz * s, ry: Math.abs(ux) > 0.5 ? 0 : Math.PI / 2, len: Math.round(len * 100) / 100 });
  };

  // Kolom blok & sumbu jalan tegak (yang terlalu rapat digabung).
  const cols: { minX: number; maxX: number; blocks: Blk[] }[] = [];
  for (const b of [...blocks].sort((p, r) => p.originX - r.originX)) {
    const x0 = b.originX, x1 = b.originX + b.slots * PITCH.teu;
    const c = cols.find((k) => x0 < k.maxX && x1 > k.minX);
    if (c) { c.minX = Math.min(c.minX, x0); c.maxX = Math.max(c.maxX, x1); c.blocks.push(b); }
    else cols.push({ minX: x0, maxX: x1, blocks: [b] });
  }
  const raw = cols.flatMap((c) => [c.minX - SPINE_GAP, c.maxX + SPINE_GAP]).sort((a, b) => a - b);
  const xs: number[] = [];
  for (const x of raw) {
    if (xs.length && x - xs[xs.length - 1] < TILE + 2) xs[xs.length - 1] = (xs[xs.length - 1] + x) / 2;
    else xs.push(x);
  }
  const spineOf = (x: number) => xs.reduce((best, s) => (Math.abs(s - x) < Math.abs(best - x) ? s : best), xs[0]);

  // Jalan atas/bawah di luar lapangan DAN di luar lorong blok terluar (lorong
  // blok paling atas/bawah bisa berada di luar kotak blok), dengan ruang satu
  // ubin untuk simpangnya.
  const laneZ = (b: Blk) => b.originZ + (b.rows * PITCH.row) / 2 + laneSide(b) * ((b.rows * PITCH.row) / 2 + AISLE_MID);
  const lanesZ = blocks.map(laneZ);
  const topZ = Math.max(yard.maxZ + EDGE_GAP, Math.max(...lanesZ) + TILE + 2);
  const bottomZ = Math.min(yard.minZ - EDGE_GAP, Math.min(...lanesZ) - TILE - 2);
  const entryX = Math.min(quayX0 + 20, xs[0]);
  const exitX = Math.max(quayX1 - 20, xs[xs.length - 1]);
  const gateX = spineOf((xs[0] + xs[xs.length - 1]) / 2);

  // Simpang lorong blok di tiap jalan tegak: z → lengan ke timur/barat.
  const tees = new Map<number, Map<number, Set<Dir>>>(xs.map((x) => [x, new Map()]));
  for (const c of cols) {
    const lx = spineOf(c.minX - SPINE_GAP), rx = spineOf(c.maxX + SPINE_GAP);
    for (const b of c.blocks) {
      const z = laneZ(b);
      if (z - bottomZ < TILE + 1 || topZ - z < TILE + 1) { skipped.push(b.id); continue; }
      const x0 = b.originX, x1 = b.originX + b.slots * PITCH.teu;
      for (const [sx, dir, edge] of [[lx, 'E', x0], [rx, 'W', x1]] as const) {
        const m = tees.get(sx)!;
        const near = [...m.keys()].find((k) => Math.abs(k - z) < TILE + 0.5 && Math.abs(k - z) > 0.01);
        if (near !== undefined) { skipped.push(b.id); continue; }
        if (!m.has(z)) m.set(z, new Set());
        m.get(z)!.add(dir);
        // Penghubung simpang → ujung lorong blok (lorong bawaan blok mulai di ujung blok).
        straight({ x: sx, z }, { x: edge, z }, HALF, 0);
      }
    }
  }

  // Jalan tegak: simpang lorong + ujung atas & bawah.
  for (const x of xs) {
    const zs = [...tees.get(x)!.keys()].sort((a, b) => a - b);
    for (const z of zs) junction(x, z, ['N', 'S', ...tees.get(x)!.get(z)!]);
    const stops = [bottomZ, ...zs, topZ];
    for (let i = 1; i < stops.length; i++) straight({ x, z: stops[i - 1] }, { x, z: stops[i] });
  }

  // Jalan atas (dengan gate) & jalan bawah (diperpanjang ke ujung dermaga).
  xs.forEach((x, i) => {
    junction(x, topZ, ['N', ...(i > 0 ? ['W' as Dir] : []), ...(i < xs.length - 1 ? ['E' as Dir] : []), ...(x === gateX ? ['S' as Dir] : [])]);
    if (i > 0) straight({ x: xs[i - 1], z: topZ }, { x, z: topZ });
  });
  const bx = [...new Set([entryX, ...xs, exitX])].sort((a, b) => a - b);
  bx.forEach((x, i) => {
    const arms: Dir[] = [];
    if (i > 0) arms.push('W');
    if (i < bx.length - 1) arms.push('E');
    if (xs.includes(x)) arms.push('S');
    if (x === entryX || x === exitX) arms.push('N');
    junction(x, bottomZ, arms);
    if (i > 0) straight({ x: bx[i - 1], z: bottomZ }, { x, z: bottomZ });
  });

  // Penghubung ke lajur bawah crane di kedua ujung dermaga (masuk barat, keluar timur).
  const quayLaneZ = q.edgeZ + RAIL_SEA_OFFSET + 13;
  for (const x of [entryX, exitX]) straight({ x, z: bottomZ }, { x, z: quayLaneZ }, HALF, 0);

  // Jalan gate + aset gate (sumbu lokal X searah jalan → ry = π/2).
  straight({ x: gateX, z: topZ }, { x: gateX, z: topZ + HALF + GATE_ROAD }, HALF, 0);
  const equipment: LayoutEquipment[] = [{ id: 'dermaga-gate-1', kind: 'gate', x: gateX, z: topZ + HALF + GATE_ROAD + 4, ry: Math.PI / 2 }];

  return { roads, equipment, quayLaneZ, entryX, exitX, skipped };
}
