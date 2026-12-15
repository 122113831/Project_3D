import { keepLeft, makeRoute, roundCorners, sampleRoute, type Route } from '@/lib/roadGraph';
import { BOX } from '@/lib/constants';
import type { YardContainer } from '@/lib/types';
import type { Net, Pt } from './terminalRoads';
import { route } from './terminalRoads';

/**
 * Siklus truk pelabuhan — fungsi murni (diuji).
 *
 * Tiap truk menjalankan siklus TETAP berupa urutan langkah "jalan" (rute di
 * jaringan jalan terminal) dan "tunggu" (dilayani STS di dermaga atau RTG di
 * blok), berulang. Simulasinya (stepSim) menjaga JARAK IRING: truk berhenti di
 * belakang truk searah di depannya — termasuk yang sedang dilayani — jadi
 * antrean di bawah crane dan RTG teratur dan tidak ada yang bertabrakan.
 * Truk masuk bergiliran (spawnAt) dan hanya bila titik awalnya kosong.
 *
 *   Bongkar (DISC): dermaga ─ tunggu STS (naik) ─▶ blok ─ tunggu RTG (turun) ─▶ dermaga
 *   Muat (LOAD):    dermaga ─▶ blok ─ tunggu RTG (naik) ─▶ dermaga ─ tunggu STS (turun)
 *   Truk luar:      luar ─▶ gate ─▶ blok ─ tunggu RTG ─▶ gate ─▶ luar
 */
export const DRIVE_MS = 8; // m/s, sama dengan truk lapangan
export const WAIT_STS = 22; // detik dilayani crane STS
export const WAIT_RTG = 18; // detik dilayani RTG / RS di blok
export const WAIT_GATE = 4; // detik pemeriksaan di gate

export type Load = { no: string; color: string; size: 20 | 40; ctr?: YardContainer } | null;

/**
 * Pusat kontainer di chassis berada LOAD_BEHIND meter di belakang titik acuan
 * traktor (sama dengan truk lapangan, Traffic.tsx loadAt: 1,3 − 12,19/2).
 * Truk berhenti dengan KONTAINER-nya — bukan traktornya — tepat di bay.
 */
export const LOAD_BEHIND = BOX.len40 / 2 - 1.3;
/** Sama, menurut ukuran: 20ft duduk di DEPAN chassis, tepat di belakang kepala truk. */
export const loadBehind = (size: number): number => (size === 40 ? BOX.len40 : BOX.len20) / 2 - 1.3;

export type Leg =
  | { kind: 'drive'; route: Route; dur: number; load: Load }
  | { kind: 'wait'; at: { x: number; z: number; ry: number }; dur: number; load: Load; what: 'sts' | 'rtg' | 'gate' };

export type Cycle = { legs: Leg[]; total: number };

/** Rute jalan yang dihaluskan: lajur kiri (Indonesia) + tikungan membulat. */
export function driveRoute(net: Pick<Net, 'nodes' | 'adj'>, from: Pt, to: Pt, heading?: number): Route | null {
  const raw = route(net, from, to, heading);
  if (!raw) return null;
  return makeRoute(roundCorners(keepLeft(raw, 2.2, 1, 1), 7, 5));
}

/**
 * Arah hadap di ujung rute, dari 6 m terakhir. Sampel di titik paling ujung
 * bisa miring (ruas terakhir menyambung lajur kiri ke titik henti di tengah
 * lajur) — arah yang salah itu dulu membuat truk berbalik arah saat berangkat.
 */
function endHeading(r: Route): number {
  const a = sampleRoute(r, Math.max(0, r.length - 6));
  const b = r.pts[r.pts.length - 1];
  const dx = b.x - a.x, dz = b.z - a.z;
  return Math.hypot(dx, dz) > 0.5 ? Math.atan2(-dz, dx) : sampleRoute(r, r.length).ry;
}

/** Penyusun siklus: menyambung langkah, mengingat posisi & arah terakhir. */
export class CycleBuilder {
  legs: Leg[] = [];
  pos: Pt;
  ry = 0;
  constructor(private net: Pick<Net, 'nodes' | 'adj'> & Partial<Pick<Net, 'quayEntry' | 'quayExit'>>, start: Pt) {
    this.pos = start;
  }
  /**
   * Coba satu pekerjaan; bila gagal (blok tidak terjangkau jalan), semua
   * langkahnya dibatalkan dan truk melanjutkan dari keadaan sebelumnya.
   */
  attempt(fn: (b: this) => boolean): boolean {
    const save = { n: this.legs.length, pos: this.pos, ry: this.ry, exitTo: this.exitTo, exitTo2: this.exitTo2 };
    if (fn(this)) return true;
    this.legs.length = save.n;
    this.pos = save.pos;
    this.ry = save.ry;
    this.exitTo = save.exitTo;
    this.exitTo2 = save.exitTo2;
    return false;
  }
  /** Ruas lurus dari posisi sekarang (tanpa graf). */
  straight(to: Pt, load: Load) {
    const r = makeRoute([this.pos, to]);
    if (r.length < 0.5) return;
    this.legs.push({ kind: 'drive', route: r, dur: r.length / DRIVE_MS, load });
    this.ry = endHeading(r);
    this.pos = to;
  }
  /** Masuk dermaga lewat ujung barat, melaju ke timur sampai titik henti. */
  quayIn(stop: Pt, load: Load, size: 20 | 40 = 40): boolean {
    const entry = this.net.quayEntry;
    if (!entry) return this.drive(stop, load);
    if (!this.drive(entry, load)) return false;
    // Kontainer (bukan traktor) tepat di bawah spreader STS.
    this.straight({ x: Math.max(stop.x + loadBehind(size), entry.x), z: entry.z }, load);
    return true;
  }
  /** Lanjut ke timur sampai ujung keluar dermaga. */
  quayOut(load: Load) {
    const exit = this.net.quayExit;
    if (exit) this.straight(exit, load);
  }
  /** Truk tiba di ujung siklus: bila masih di lajur layanan, keluar maju dulu. */
  finish(start: Pt, load: Load): boolean {
    return this.drive(start, load);
  }
  /** Titik keluar maju dari lajur layanan, dipakai di awal langkah jalan berikutnya. */
  private exitTo: Pt | null = null;
  /** Lanjutan keluar: belok kembali ke jalan lorong, lalu lurus sejajar lorong. */
  private exitTo2: Pt[] = [];
  /**
   * Ke titik henti di lajur layanan (di bawah RTG): lewat jalan lorong sampai
   * 18 m sebelum titik henti, lalu belok masuk sejajar blok. Keluarnya maju,
   * kembali ke jalan lorong 18 m sesudahnya — tidak putar balik di tempat.
   */
  /**
   * @param axis arah memanjang blok (vektor satuan). Truk berhenti SEJAJAR
   *   sumbu ini — lurus di lajur layanan, di bawah portal RTG — tidak miring
   *   mengikuti arah datangnya rute. Arah majunya dipilih searah datangnya.
   */
  toStop(stop: Pt, aisle: Pt, load: Load, axis?: Pt, size: 20 | 40 = 40): boolean {
    const behind = loadBehind(size);
    const probe = driveRoute(this.net, this.exitTo ?? this.pos, aisle, this.legs.length ? this.ry : undefined);
    if (!probe) return false;
    const h = endHeading(probe);
    let ux = Math.cos(h), uz = -Math.sin(h);
    if (axis) {
      const s = axis.x * ux + axis.z * uz >= 0 ? 1 : -1;
      ux = axis.x * s;
      uz = axis.z * s;
    }
    const at = (p: Pt, k: number): Pt => ({ x: p.x + ux * k, z: p.z + uz * k });
    // Titik acuan traktor: kontainernya (LOAD_BEHIND di belakang) tepat di bay.
    const truck = at(stop, behind);
    // Jalan lorong → belok masuk → lurus sejajar blok ±16 m sampai titik henti.
    if (!this.drive(at(aisle, behind - 28), load)) return false;
    this.straight(at(truck, -16), load);
    this.straight(truck, load);
    this.exitTo = at(truck, 9);
    this.exitTo2 = [at(aisle, behind + 24), at(aisle, behind + 30)];
    return true;
  }
  drive(to: Pt, load: Load): boolean {
    if (this.exitTo) {
      const e = this.exitTo;
      this.exitTo = null;
      this.straight(e, load);
      for (const p of this.exitTo2) this.straight(p, load);
      this.exitTo2 = [];
    }
    if (Math.hypot(to.x - this.pos.x, to.z - this.pos.z) < 0.5) return true;
    // Lanjut searah hadap terakhir (tidak putar balik di tempat).
    const r = driveRoute(this.net, this.pos, to, this.legs.length ? this.ry : undefined);
    if (!r || r.length < 0.5) return false;
    this.legs.push({ kind: 'drive', route: r, dur: r.length / DRIVE_MS, load });
    this.ry = endHeading(r);
    this.pos = to;
    return true;
  }
  wait(dur: number, load: Load, what: 'sts' | 'rtg' | 'gate') {
    this.legs.push({ kind: 'wait', at: { x: this.pos.x, z: this.pos.z, ry: this.ry }, dur, load, what });
  }
  build(): Cycle | null {
    const total = this.legs.reduce((s, l) => s + l.dur, 0);
    return total > 0 ? { legs: this.legs, total } : null;
  }
}

/** Pose truk pada waktu t (detik) dalam siklusnya; `phase` menggeser awal siklus. */
export function poseAt(c: Cycle, t: number, phase = 0): { x: number; z: number; ry: number; load: Load; leg: Leg } {
  let u = (((t + phase) % c.total) + c.total) % c.total;
  for (const leg of c.legs) {
    if (u <= leg.dur) {
      if (leg.kind === 'wait') return { ...leg.at, load: leg.load, leg };
      const p = sampleRoute(leg.route, (u / leg.dur) * leg.route.length);
      return { ...p, load: leg.load, leg };
    }
    u -= leg.dur;
  }
  const last = c.legs[c.legs.length - 1];
  return last.kind === 'wait' ? { ...last.at, load: last.load, leg: last } : { ...sampleRoute(last.route, last.route.length), load: last.load, leg: last };
}

/** Hash deterministik 0..1 dari teks (pilihan blok/slot yang stabil). */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10007) / 10007;
}

// --- simulasi antrean --------------------------------------------------------

/** Jarak iring pusat-ke-pusat (traktor + chassis 40ft ±17 m). */
export const FOLLOW = 21;
/** Lebar lajur: truk di sebelah (lajur lain) tidak menghalangi. */
const LANE_HALF = 3.2; // lajur kiri digeser 2,2 m: truk searah di lajur yang sama tetap tertangkap, arah berlawanan (4,4 m) tidak
/** Batas berhenti terus-menerus sebelum dipaksa jalan (cegah kunci mati). */
const MAX_HOLD = 12;

export type SimTruck = {
  cycle: Cycle;
  spawnAt: number;
  active: boolean;
  leg: number;
  /** Jarak di rute (jalan) atau detik berlalu (tunggu). */
  s: number;
  hold: number;
  x: number;
  z: number;
  ry: number;
  load: Load;
};

export function newSimTruck(cycle: Cycle, spawnAt: number): SimTruck {
  const p = poseAt(cycle, 0);
  return { cycle, spawnAt, active: false, leg: 0, s: 0, hold: 0, x: p.x, z: p.z, ry: p.ry, load: p.load };
}

/** Truk lain menghalangi: di depan dalam jarak iring, di lajur yang sama, dan searah atau diam. */
export function blockedBy(me: SimTruck, o: SimTruck): boolean {
  const fx = Math.cos(me.ry), fz = -Math.sin(me.ry);
  const dx = o.x - me.x, dz = o.z - me.z;
  const ahead = dx * fx + dz * fz;
  if (ahead <= 0.5 || ahead > FOLLOW) return false;
  const side = Math.abs(-dx * fz + dz * fx);
  if (side > LANE_HALF) return false;
  const oLeg = o.cycle.legs[o.leg];
  if (oLeg.kind === 'wait') return true; // sedang dilayani: antre di belakangnya
  const same = Math.cos(o.ry - me.ry);
  return same > 0.3;
}

function place(t: SimTruck) {
  const leg = t.cycle.legs[t.leg];
  if (leg.kind === 'wait') {
    t.x = leg.at.x; t.z = leg.at.z; t.ry = leg.at.ry;
  } else {
    const p = sampleRoute(leg.route, Math.min(t.s, leg.route.length));
    t.x = p.x; t.z = p.z; t.ry = p.ry;
  }
  t.load = leg.load;
}

/**
 * Titik henti yang dituju langkah ke-i, bila langkah i (dan langkah jalan
 * sesudahnya, total < 35 m) berakhir di titik layanan. Sebelum memulai langkah
 * itu truk menunggu sampai area titik henti kosong — satu truk dilayani di
 * satu titik, yang lain antre di jalan lorong (tidak berdempetan di bawah RTG).
 */
const claimCache = new WeakMap<Cycle, (Pt | null)[]>();
function claims(c: Cycle): (Pt | null)[] {
  const hit = claimCache.get(c);
  if (hit) return hit;
  const out = c.legs.map((_, i) => {
    let total = 0;
    for (let k = i; k < c.legs.length; k++) {
      const l = c.legs[k];
      if (l.kind === 'wait') return k > i && l.what !== 'gate' ? { x: l.at.x, z: l.at.z } : null;
      total += l.route.length;
      if (total > 35) return null;
    }
    return null;
  });
  claimCache.set(c, out);
  return out;
}

/** Satu langkah simulasi (mengubah daftar di tempat). */
export function stepSim(list: SimTruck[], dt: number, now: number, speed = 1) {
  for (const t of list) {
    if (!t.active) {
      if (now < t.spawnAt) continue;
      place(t);
      const clear = list.every((o) => o === t || !o.active || Math.hypot(o.x - t.x, o.z - t.z) > FOLLOW + 2);
      if (clear) t.active = true;
      continue;
    }
    const leg = t.cycle.legs[t.leg];
    if (leg.kind === 'wait') {
      t.s += dt * speed;
      if (t.s >= leg.dur) { t.leg = (t.leg + 1) % t.cycle.legs.length; t.s = 0; }
      place(t);
      continue;
    }
    // Antre di belakang truk yang SEDANG DILAYANI (crane/RTG/gate): tunggu
    // sampai ia pergi, tanpa batas — pelayanannya pasti selesai. Batas
    // MAX_HOLD hanya untuk sesama truk yang berjalan (cegah kunci mati).
    // Titik henti di depan masih ditempati truk lain: tunggu di jalan lorong.
    const claim = t.s === 0 ? claims(t.cycle)[t.leg] : null;
    if (claim && list.some((o) => o !== t && o.active && Math.hypot(o.x - claim.x, o.z - claim.z) < FOLLOW)) continue;
    let behindServed = false, blocked = false;
    for (const o of list) {
      if (o === t || !o.active || !blockedBy(t, o)) continue;
      blocked = true;
      if (o.cycle.legs[o.leg].kind === 'wait') behindServed = true;
    }
    if (behindServed) continue;
    if (blocked && t.hold < MAX_HOLD) { t.hold += dt; continue; }
    t.hold = 0;
    t.s += DRIVE_MS * dt * speed;
    if (t.s >= leg.route.length) { t.leg = (t.leg + 1) % t.cycle.legs.length; t.s = 0; }
    place(t);
  }
}
