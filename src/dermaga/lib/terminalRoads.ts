import { PITCH } from '@/lib/constants';
import { aroundBlock, bayOffsetX, laneSide } from '@/lib/yard';
import type { YardBlock } from '@/lib/types';
import { RAIL_SEA_OFFSET, type QuayFrame, type YardBounds } from './layout';

/**
 * Jaringan jalan TERMINAL untuk siklus truk — fungsi murni (diuji).
 *
 * Tata letak terminal tidak punya gate maupun ubin jalan, jadi jaringannya
 * dibangun dari kotak lapangan, blok, dan dermaga (tidak disimpan ke DB):
 *
 *   gate in/out ── jalan atas (sisi darat, +Z) ──┐
 *                                                │ jalan tegak kiri/kanan
 *   lajur layanan tiap blok (tempat RTG melayani truk) ──┤ tiap kolom blok
 *                                                │
 *   jalan bawah (sisi dermaga, -Z) ── penghubung ── lajur bawah crane STS
 *
 * Satuan meter, koordinat dunia lapangan.
 */
export type Pt = { x: number; z: number };
export type Net = {
  nodes: Pt[];
  adj: { to: number; w: number }[][];
  /** Ruas jalan untuk digambar (pasangan titik), dikelompokkan per jenis. */
  segments: { kind: 'road' | 'lane' | 'quay' | 'gate'; a: Pt; b: Pt }[];
  gate: { inside: number; outside: Pt; x: number; z: number };
  /** Z lajur bawah crane & penghubung dermaga. */
  quayLaneZ: number;
  /** Ujung masuk (barat) dan keluar (timur) lajur dermaga — satu arah. */
  quayEntry: Pt;
  quayExit: Pt;
  bottomZ: number;
  topZ: number;
};

/** Jarak jalan tegak dari ujung blok terluar sebuah kolom. */
const SPINE_GAP = 14;
/** Jarak jalan atas/bawah dari tepi lapangan. */
const EDGE_GAP = 9;
/** Pitch titik pada ruas panjang (supaya rute bisa berbelok di mana saja). */
const STEP = 12;
/** Pusat lajur layanan dari tepi blok (LANE.service 0,9–5,1 m). */
export const SERVICE_OFFSET = 3.0;

class Builder {
  nodes: Pt[] = [];
  adj: { to: number; w: number }[][] = [];
  segments: Net['segments'] = [];
  node(p: Pt): number {
    const i = this.nodes.findIndex((n) => Math.hypot(n.x - p.x, n.z - p.z) < 1.2);
    if (i >= 0) return i;
    this.nodes.push(p);
    this.adj.push([]);
    return this.nodes.length - 1;
  }
  link(a: number, b: number) {
    if (a === b || this.adj[a].some((e) => e.to === b)) return;
    const w = Math.hypot(this.nodes[a].x - this.nodes[b].x, this.nodes[a].z - this.nodes[b].z);
    this.adj[a].push({ to: b, w });
    this.adj[b].push({ to: a, w });
  }
  /** Ruas lurus a→b dipecah tiap STEP, semua titik tersambung berurutan. */
  line(a: Pt, b: Pt, kind: Net['segments'][number]['kind']): number[] {
    const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / STEP));
    const ids: number[] = [];
    for (let i = 0; i <= n; i++) ids.push(this.node({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }));
    for (let i = 1; i < ids.length; i++) this.link(ids[i - 1], ids[i]);
    this.segments.push({ kind, a, b });
    return ids;
  }
  /** Titik terdekat pada daftar, untuk menyambung ruas yang bersilangan. */
  nearestOn(ids: number[], p: Pt): number {
    let best = ids[0], d = Infinity;
    for (const i of ids) {
      const dd = Math.hypot(this.nodes[i].x - p.x, this.nodes[i].z - p.z);
      if (dd < d) { d = dd; best = i; }
    }
    return best;
  }
}

type Blk = Pick<YardBlock, 'id' | 'originX' | 'originZ' | 'slots' | 'rows' | 'rot' | 'truckLane'>;

/** Ujung lajur layanan sebuah blok (dunia), dari ujung blok diperpanjang `ext`. */
function laneEnds(b: Blk, ext: number): [Pt, Pt] {
  const len = b.slots * PITCH.teu;
  const dz = laneSide(b) * ((b.rows * PITCH.row) / 2 + SERVICE_OFFSET);
  const [ax, az] = aroundBlock(b, -len / 2 - ext, dz);
  const [bx, bz] = aroundBlock(b, len / 2 + ext, dz);
  return [{ x: ax, z: az }, { x: bx, z: bz }];
}

/** Kelompokkan blok per kolom: blok yang rentang X-nya bertumpang tindih. */
function columns(blocks: readonly Blk[]): { minX: number; maxX: number; blocks: Blk[] }[] {
  const cols: { minX: number; maxX: number; blocks: Blk[] }[] = [];
  for (const b of [...blocks].sort((p, q) => p.originX - q.originX)) {
    const x0 = b.originX, x1 = b.originX + b.slots * PITCH.teu;
    const c = cols.find((k) => x0 < k.maxX && x1 > k.minX);
    if (c) { c.minX = Math.min(c.minX, x0); c.maxX = Math.max(c.maxX, x1); c.blocks.push(b); }
    else cols.push({ minX: x0, maxX: x1, blocks: [b] });
  }
  return cols;
}

export function buildTerminalNet(blocks: readonly Blk[], yard: YardBounds, q: QuayFrame, quayX0: number, quayX1: number): Net {
  const B = new Builder();
  const topZ = yard.maxZ + EDGE_GAP;
  const bottomZ = yard.minZ - EDGE_GAP;
  const cols = columns(blocks);
  const spineXs: number[] = [];
  for (const c of cols) spineXs.push(c.minX - SPINE_GAP, c.maxX + SPINE_GAP);
  const xs = [...new Set(spineXs.map((x) => Math.round(x * 10) / 10))].sort((a, b) => a - b);

  // Jalan atas & bawah selebar semua jalan tegak; jalan tegak di antaranya.
  const top = B.line({ x: xs[0], z: topZ }, { x: xs[xs.length - 1], z: topZ }, 'road');
  // Ujung masuk/keluar dermaga: jalan bawah diperpanjang sampai ke sana.
  const entryX = quayX0 + 14;
  const exitX = quayX1 - 14;
  const bottom = B.line({ x: Math.min(xs[0], entryX), z: bottomZ }, { x: Math.max(xs[xs.length - 1], exitX), z: bottomZ }, 'road');
  // Lajur layanan tiap blok membentang dari jalan tegak kiri ke jalan tegak
  // kanan kolomnya: bagian di samping blok = lajur layanan, sisanya jalan
  // penghubung. Titik ujungnya TEPAT di garis jalan tegak, dan jalan tegak
  // dibangun melewati titik-titik itu — simpang T sejati di badan jalan (tidak
  // ada ruas penghubung pendek yang membuat tikungan melingkar).
  const snap = (x: number) => Math.round(x * 10) / 10;
  const stops = new Map<number, number[]>(xs.map((x) => [x, []]));
  for (const c of cols) {
    const lx = snap(c.minX - SPINE_GAP), rx = snap(c.maxX + SPINE_GAP);
    for (const blk of c.blocks) {
      const [la, le] = laneEnds(blk, 0);
      const z = la.z;
      stops.get(lx)?.push(z);
      stops.get(rx)?.push(z);
      const x0 = Math.min(la.x, le.x), x1 = Math.max(la.x, le.x);
      B.line({ x: lx, z }, { x: x0, z }, 'road');
      B.line({ x: x0, z }, { x: x1, z }, 'lane');
      B.line({ x: x1, z }, { x: rx, z }, 'road');
    }
  }
  xs.forEach((x) => {
    const zs = [bottomZ, ...(stops.get(x) ?? []).filter((z) => z > bottomZ && z < topZ), topZ].sort((p, q) => p - q);
    for (let i = 1; i < zs.length; i++) if (zs[i] - zs[i - 1] > 0.5) B.line({ x, z: zs[i - 1] }, { x, z: zs[i] }, 'road');
    B.link(B.node({ x, z: bottomZ }), B.nearestOn(bottom, { x, z: bottomZ }));
    B.link(B.node({ x, z: topZ }), B.nearestOn(top, { x, z: topZ }));
  });

  // Gate in/out: di tengah jalan atas, keluar ke arah darat (+Z).
  const gx = (xs[0] + xs[xs.length - 1]) / 2;
  const gateIn = B.nearestOn(top, { x: gx, z: topZ });
  const gateNode = B.node({ x: B.nodes[gateIn].x, z: topZ + 26 });
  B.link(gateIn, gateNode);
  B.segments.push({ kind: 'gate', a: { x: B.nodes[gateIn].x, z: topZ }, b: { x: B.nodes[gateIn].x, z: topZ + 60 } });

  // Dermaga SATU ARAH, dari ujung ke ujung: masuk di ujung barat, melaju
  // sepanjang lajur bawah crane ke timur, keluar di ujung timur. Lajur itu
  // sendiri TIDAK masuk graf (rute tidak boleh memotong lewat dermaga atau
  // melawan arah) — perjalanan di dermaga disusun CycleBuilder.quayIn/quayOut.
  const quayLaneZ = q.edgeZ + RAIL_SEA_OFFSET + 13;
  B.segments.push({ kind: 'quay', a: { x: entryX, z: quayLaneZ }, b: { x: exitX, z: quayLaneZ } });
  for (const x of [entryX, exitX]) {
    const ids = B.line({ x, z: bottomZ }, { x, z: quayLaneZ }, 'road');
    B.link(ids[0], B.nearestOn(bottom, { x, z: bottomZ }));
  }
  return {
    nodes: B.nodes,
    adj: B.adj,
    segments: B.segments,
    gate: { inside: gateNode, outside: { x: B.nodes[gateIn].x, z: topZ + 60 }, x: B.nodes[gateIn].x, z: topZ + 30 },
    quayLaneZ,
    quayEntry: { x: entryX, z: quayLaneZ },
    quayExit: { x: exitX, z: quayLaneZ },
    bottomZ,
    topZ,
  };
}

/** Titik node terdekat. */
export function nearestNode(net: Pick<Net, 'nodes'>, p: Pt): number {
  let best = 0, d = Infinity;
  net.nodes.forEach((n, i) => {
    const dd = Math.hypot(n.x - p.x, n.z - p.z);
    if (dd < d) { d = dd; best = i; }
  });
  return best;
}

/** Rute terpendek antar dua titik sembarang (masuk/keluar lewat node terdekat). */
export function route(net: Pick<Net, 'nodes' | 'adj'>, from: Pt, to: Pt, heading?: number): Pt[] | null {
  // Berangkat ke titik jalan di DEPAN truk (menurut arah hadapnya), bukan yang
  // terdekat — yang terdekat bisa di belakang, dan rute lalu mundur dulu.
  let s = nearestNode(net, from);
  const fx = heading !== undefined ? Math.cos(heading) : 0, fz = heading !== undefined ? -Math.sin(heading) : 0;
  if (heading !== undefined) {
    let best = Infinity;
    net.nodes.forEach((p, i) => {
      const dx = p.x - from.x, dz = p.z - from.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5 || d > 40 || (dx * fx + dz * fz) < 0.7 * d) return;
      if (d < best) { best = d; s = i; }
    });
  }
  const t = nearestNode(net, to);
  const n = net.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  dist[s] = 0;
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
    if (u < 0 || u === t) break;
    done[u] = 1;
    for (const e of net.adj[u]) {
      // Dari simpul pertama, jangan balik arah (truk tidak bisa putar di
      // tempat): kalau tujuannya di belakang, maju dulu ke simpang berikutnya.
      if (u === s && heading !== undefined) {
        const dx = net.nodes[e.to].x - net.nodes[s].x, dz = net.nodes[e.to].z - net.nodes[s].z;
        if (dx * fx + dz * fz < -0.3 * Math.hypot(dx, dz)) continue;
      }
      const nd = dist[u] + e.w;
      if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; }
    }
  }
  if (!Number.isFinite(dist[t])) return null;
  const path: Pt[] = [];
  for (let v = t; v >= 0; v = prev[v]) path.push(net.nodes[v]);
  path.reverse();
  return noBacktrack([from, ...path, to]);
}

/**
 * Buang titik yang membuat lintasan berbalik arah (belok > ±95°) dan titik
 * kembar. Jaringan ini hanya punya belokan 90°; belokan lebih tajam selalu
 * berarti "mundur ke node terdekat lalu kembali" di ujung rute — yang setelah
 * tikungan dibulatkan menjadi lingkaran kecil (truk berputar 360°).
 */
export function noBacktrack(pts: Pt[]): Pt[] {
  const out = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) > 0.5);
  for (let changed = true; changed && out.length > 2; ) {
    changed = false;
    for (let i = 1; i < out.length - 1; i++) {
      const a = out[i - 1], b = out[i], c = out[i + 1];
      const ux = b.x - a.x, uz = b.z - a.z, vx = c.x - b.x, vz = c.z - b.z;
      const cos = (ux * vx + uz * vz) / ((Math.hypot(ux, uz) * Math.hypot(vx, vz)) || 1);
      if (cos < -0.09) { out.splice(i, 1); changed = true; break; }
    }
  }
  return out;
}

/** Titik berhenti truk di lajur layanan sebuah blok, di depan slot `bayIndex`. */
export function blockStop(b: Blk & { slotStart?: 'L' | 'R' }, bayIndex: number, size: 20 | 40): Pt {
  const len = b.slots * PITCH.teu;
  const dx = bayOffsetX(b, Math.max(0, Math.min(b.slots - (size === 40 ? 2 : 1), bayIndex)), size) - len / 2;
  const dz = laneSide(b) * ((b.rows * PITCH.row) / 2 + SERVICE_OFFSET);
  const [x, z] = aroundBlock(b, dx, dz);
  return { x, z };
}

/** Garis tengah jalan lorong blok dari tepi blok (sama dengan buildRoadGraph). */
const AISLE_MID = 15.2;
/** Titik di jalan lorong blok yang sejajar titik henti (tempat truk belok masuk/keluar lajur layanan). */
export function blockAisle(b: Blk & { slotStart?: 'L' | 'R' }, bayIndex: number, size: 20 | 40): Pt {
  const len = b.slots * PITCH.teu;
  const dx = bayOffsetX(b, Math.max(0, Math.min(b.slots - (size === 40 ? 2 : 1), bayIndex)), size) - len / 2;
  const dz = laneSide(b) * ((b.rows * PITCH.row) / 2 + AISLE_MID);
  const [x, z] = aroundBlock(b, dx, dz);
  return { x, z };
}

/**
 * Node yang terjangkau dari `from` (BFS di graf jalan). Dipakai untuk memilih
 * blok yang benar-benar tersambung jalan — blok baru otomatis ikut begitu
 * jalannya dibuat di editor.
 */
export function reachableSet(net: Pick<Net, 'nodes' | 'adj'>, from: Pt): Set<number> {
  const s = nearestNode(net, from);
  const seen = new Set<number>([s]);
  const queue = [s];
  while (queue.length) {
    const u = queue.shift()!;
    for (const e of net.adj[u]) if (!seen.has(e.to)) { seen.add(e.to); queue.push(e.to); }
  }
  return seen;
}

/** Titik terjangkau bila node terdekatnya (≤ maxGap m) ada di himpunan terjangkau. */
export function isReachable(net: Pick<Net, 'nodes'>, set: Set<number>, p: Pt, maxGap = 12): boolean {
  const i = nearestNode(net, p);
  return set.has(i) && Math.hypot(net.nodes[i].x - p.x, net.nodes[i].z - p.z) <= maxGap;
}
