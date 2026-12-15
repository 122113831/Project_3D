'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { GLTF } from 'three-stdlib';
import { BOX, PITCH } from '@/lib/constants';
import { TRUCK_MODEL_URL, truckModelFor } from '@/lib/containerModel';
import { createChassisGeometry } from '@/lib/geometry';
import type { YardBlock, YardContainer } from '@/lib/types';
import { CarriedContainer } from '@/components/three/CarriedContainer';
import { useLivery } from '@/store/useLivery';
import { useTraffic } from '@/store/useTraffic';
import { useYardView } from '@/store/useYardView';
import { vesselPose, yardBounds, type QuayFrame } from '../lib/layout';
import { CycleBuilder, hash01, loadBehind, newSimTruck, stepSim, WAIT_GATE, WAIT_RTG, WAIT_STS, type Cycle, type Load, type SimTruck } from '../lib/portCycle';
import { bayCenterX, deckPairs, shipFit } from '../lib/shipFit';
import { buildRoadGraph } from '@/lib/roadGraph';
import { useEditor } from '@/store/useEditor';
import { blockAisle, blockStop, isReachable, reachableSet, type Net, type Pt } from '../lib/terminalRoads';
import type { CraneJob, DermagaData, Vessel } from '../lib/types';

/** Truk internal (ITV) per crane yang punya pekerjaan, dan jumlah truk luar. */
// Truk internal (ITV) dimatikan atas permintaan (lapangan terminal tanpa truk).
// Nyalakan lagi dengan angka > 0 (mis. 3 truk per crane yang punya pekerjaan).
const ITV_PER_CRANE = 0;
// Truk luar (gate ↔ blok) dimatikan atas permintaan: lapangan terminal tanpa
// truk lalu-lalang; nyalakan lagi (mis. 3) bila data gate langsung tersedia.
const EXTERNAL_TRUCKS = 0;
const CAP = 32;

type Truck = { cycle: Cycle; kind: 'itv' | 'ext'; label: string };
/** Jeda antar truk masuk (detik). */
const SPAWN_GAP = 7;

/** Indeks posisi slot dari nomor YARD_SLOT (ganjil 1,3,5 → 0,1,2; genap 40ft → slot ganjil pertamanya). */
const slotIndex = (slot: number | null) => (slot && slot > 0 ? Math.max(0, Math.floor(((slot % 2 === 0 ? slot - 1 : slot) - 1) / 2)) : null);

/**
 * Lalu lintas pelabuhan terminal: jaringan jalan (gate in/out ─ jalan blok ─
 * jalan dermaga), gerbang, dan truk.
 *
 * - Truk internal (ITV): siklus dermaga ↔ blok mengikuti pekerjaan crane yang
 *   belum selesai (CORE_ASSIGNED_PLAN_CTR + ITEM): bongkar = STS menurunkan ke
 *   truk di bawah crane → blok → RTG; muat = blok (ITEM.YARD_BLOCK/SLOT) → RTG
 *   menaikkan → dermaga → STS. Blok tujuan bongkar yang belum tercatat
 *   dipilih deterministik di antara blok terdekat ke dermaga.
 * - Truk luar: siklus gate ↔ blok, SIMULASI (data gate langsung belum tersambung
 *   — MQTT terminal menyusul).
 *
 * Jalan, simpang, dan gate adalah ASET EDITOR (ubin jalan + gate di tata letak):
 * rute dihitung dari graf jalan editor (buildRoadGraph), jadi jalan yang diubah
 * di editor langsung dipakai. Tanpa jalan & gate di tata letak, tidak ada truk
 * (buat lewat tombol "Generate terminal roads" di editor, lihat RoadGenerator).
 * Antrean & jarak iring: portCycle.stepSim.
 */
export function PortTraffic({ q, data, craneMeter }: {
  q: QuayFrame;
  data: DermagaData;
  /** Meter dermaga tiap crane STS yang tergambar (kode → meter). */
  craneMeter: Map<string, number>;
}) {
  const yard = useYardView();
  const resolve = useLivery((s) => s.resolve);
  const blocks = useMemo(() => yard?.blocks ?? [], [yard]);
  const roads = useEditor((s) => s.layout?.roads);
  const equipment = useEditor((s) => s.layout?.equipment);
  const net = useMemo(() => editorNet(blocks, roads ?? [], equipment ?? [], q), [blocks, roads, equipment, q]);

  const trucks = useMemo(() => (net ? planTrucks(net, blocks, data, q, craneMeter, resolve) : []), [net, blocks, data, q, craneMeter, resolve]);

  if (!net) return null;
  return (
    <group name="port-traffic">
      <Trucks trucks={trucks} />
    </group>
  );
}

/**
 * Jaringan jalan dari ASET EDITOR. Lajur dermaga = node graf di atas lantai
 * dermaga dengan Z paling laut (ujung penghubung dermaga); ujung barat =
 * masuk, ujung timur = keluar. null bila tata letak belum punya jalan, gate,
 * atau penghubung ke dermaga.
 */
function editorNet(
  blocks: readonly YardBlock[],
  roads: Parameters<typeof buildRoadGraph>[1],
  equipment: Parameters<typeof buildRoadGraph>[2],
  q: QuayFrame,
): Net | null {
  if (!blocks.length || !roads.length) return null;
  const b = yardBounds(blocks, PITCH);
  if (!b) return null;
  const g = buildRoadGraph(blocks, roads, equipment, { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 });
  const gate = g.gates.find((x) => x.kind === 'in' || x.kind === 'both') ?? g.gates[0];
  const onQuay = g.nodes.filter((p) => p.z < q.landZ - 1);
  if (!gate || onQuay.length < 2) return null;
  const quayLaneZ = Math.min(...onQuay.map((p) => p.z));
  const lane = onQuay.filter((p) => Math.abs(p.z - quayLaneZ) < 1).sort((p, r) => p.x - r.x);
  if (lane.length < 2) return null;
  return {
    nodes: g.nodes,
    adj: g.adj,
    segments: [],
    gate: { inside: gate.node, outside: gate.outside, x: gate.x, z: gate.z },
    quayLaneZ,
    quayEntry: { x: lane[0].x, z: quayLaneZ },
    quayExit: { x: lane[lane.length - 1].x, z: quayLaneZ },
    bottomZ: quayLaneZ,
    topZ: gate.z,
  };
}

/** Rencana siklus semua truk (dihitung sekali per perubahan data). */
function planTrucks(
  net: Net,
  blocks: readonly YardBlock[],
  data: DermagaData,
  q: QuayFrame,
  craneMeter: Map<string, number>,
  resolve: ReturnType<typeof useLivery.getState>['resolve'],
): Truck[] {
  const out: Truck[] = [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const colorOf = (no: string, line: string) => resolve({ no, line, type: 'gp', status: 'full' })?.bodyColor ?? '#8a8f94';
  // Data kontainer untuk model realistis di chassis: dari ITEM (kontainer di
  // kapal) bila ada, selain itu data minimum dari rencana crane.
  const ctrOf = (v: Vessel, job: CraneJob): YardContainer =>
    v.onboard.find((o) => o.no === job.no)?.ctr ?? {
      no: job.no, size: job.size, type: 'gp', status: 'full', line: job.line, block: job.block ?? '—', bay: -1, row: -1, tier: 0,
      weightKg: 0, vessel: v.name, inDate: '—', filled: true, damaged: false, reefer: false, dangerous: false,
      typeCode: job.size === 40 ? 'HC' : 'GP', isoCode: job.size === 40 ? '45G1' : '22G1',
    };
  const axisOf = (b: YardBlock): Pt => ({ x: Math.cos(b.rot ?? 0), z: -Math.sin(b.rot ?? 0) });

  // Titik henti di bawah crane: di depan bay yang dikerjakan (bila diketahui).
  const quayStop = (v: Vessel, job: CraneJob): Pt => {
    const pose = vesselPose(v, q);
    const fit = shipFit(v.loa, v.beam, v.draft, deckPairs(v.onboard));
    let x = craneMeter.has(job.cc) ? q.x(craneMeter.get(job.cc)!) : pose.x;
    const lx = job.bay ? bayCenterX(fit, job.bay, job.size) : null;
    if (lx !== null) x = pose.x + lx * Math.cos(pose.yaw);
    return { x: Math.min(Math.max(x, net.quayEntry.x + 20), net.quayExit.x - 20), z: net.quayLaneZ };
  };
  // Blok: dari ITEM bila ada; selain itu salah satu dari 4 blok terdekat ke titik dermaga.
  // Blok yang lorongnya tersambung ke dermaga lewat jalan editor (dihitung
  // ulang tiap tata letak berubah — blok/jalan baru langsung ikut).
  const from = net.quayEntry;
  const reach = reachableSet(net, from);
  const linked = blocks.filter((b) => isReachable(net, reach, blockAisle(b, Math.floor(b.slots / 2), 20)));
  const blockFor = (job: CraneJob, near: Pt): { b: YardBlock; idx: number } | null => {
    // Blok dari ITEM.YARD_BLOCK (muat & bongkar yang lokasinya tercatat) —
    // dilewati bila belum ada jalannya; bongkaran tanpa lokasi: salah satu
    // dari 4 blok TERSAMBUNG yang terdekat ke dermaga.
    const b0 = job.block ? byId.get(job.block) : undefined;
    if (b0 && !linked.includes(b0)) return null;
    const pick = b0 ?? [...linked]
      .sort((a, b) => dist(near, blockStop(a, 0, 20)) - dist(near, blockStop(b, 0, 20)))
      .slice(0, 4)[Math.floor(hash01(job.no) * Math.min(4, linked.length))];
    if (!pick) return null;
    const idx = slotIndex(job.slot) ?? Math.floor(hash01(job.no + 's') * Math.max(1, pick.slots - 2));
    return { b: pick, idx };
  };

  for (const v of data.vessels) {
    const groups = new Map<string, CraneJob[]>();
    for (const j of v.jobs) groups.set(j.cc, [...(groups.get(j.cc) ?? []), j]);
    for (const [cc, jobs] of groups) {
      const n = Math.min(ITV_PER_CRANE, jobs.length);
      for (let k = 0; k < n; k++) {
        const mine = jobs.filter((_, i) => i % n === k);
        // Mulai (dan kembali) di ujung masuk dermaga.
        const start = net.quayEntry;
        const cb = new CycleBuilder(net, start);
        let ok = true;
        for (const job of mine) {
          const qs = quayStop(v, job);
          const bk = blockFor(job, qs);
          if (!bk) continue;
          const bs = blockStop(bk.b, bk.idx, job.size);
          const ba = blockAisle(bk.b, bk.idx, job.size);
          const load: Load = { no: job.no, color: colorOf(job.no, job.line), size: job.size, ctr: ctrOf(v, job) };
          // Satu pekerjaan = satu percobaan: gagal (mis. jalan terputus) →
          // dilewati, pekerjaan lain truk ini tetap jalan.
          cb.attempt((b) => {
            if (job.move === 'DISC') {
              if (!b.quayIn(qs, null, job.size)) return false;
              b.wait(WAIT_STS, load, 'sts'); // STS menurunkan kontainer ke truk
              b.quayOut(load);
              if (!b.toStop(bs, ba, load, axisOf(bk.b), job.size)) return false;
              b.wait(WAIT_RTG, null, 'rtg'); // RTG mengangkat ke tumpukan
            } else {
              if (!b.toStop(bs, ba, null, axisOf(bk.b), job.size)) return false;
              b.wait(WAIT_RTG, load, 'rtg'); // RTG menaikkan ke truk
              if (!b.quayIn(qs, load, job.size)) return false;
              b.wait(WAIT_STS, null, 'sts'); // STS memuat ke kapal
              b.quayOut(null);
            }
            return true;
          });
        }
        ok &&= cb.legs.length > 0 && cb.drive(start, null);
        const c = ok ? cb.build() : null;
        if (c) out.push({ cycle: c, kind: 'itv', label: `${cc} · ${v.name}` });
      }
    }
  }

  // Truk luar (simulasi): antar kontainer ekspor ke blok, ambil kontainer impor.
  const withBoxes = blocks.filter((b) => b.containers.length > 0);
  const gateIn: Pt = net.nodes[net.gate.inside];
  for (let t = 0; t < EXTERNAL_TRUCKS && withBoxes.length; t++) {
    const cb = new CycleBuilder(net, net.gate.outside);
    let ok = true;
    for (const leg of ['export', 'import'] as const) {
      const b = withBoxes[Math.floor(hash01(`${t}${leg}`) * withBoxes.length)];
      const c = b.containers[Math.floor(hash01(`${t}${leg}c`) * b.containers.length)];
      const stop = blockStop(b, c.bay, c.size);
      const aisle = blockAisle(b, c.bay, c.size);
      const load: Load = { no: c.no, color: colorOf(c.no, c.line), size: c.size, ctr: c };
      ok &&= cb.drive(gateIn, leg === 'export' ? load : null);
      cb.wait(WAIT_GATE, leg === 'export' ? load : null, 'gate');
      ok &&= cb.toStop(stop, aisle, leg === 'export' ? load : null, axisOf(b), c.size);
      cb.wait(WAIT_RTG, leg === 'export' ? null : load, 'rtg');
      ok &&= cb.drive(gateIn, leg === 'export' ? null : load);
      cb.wait(WAIT_GATE, leg === 'export' ? null : load, 'gate');
      ok &&= cb.drive(net.gate.outside, leg === 'export' ? null : load);
    }
    const c = ok ? cb.build() : null;
    if (c) out.push({ cycle: c, kind: 'ext', label: 'External truck (simulated)' });
  }
  return out.slice(0, CAP);
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);

useGLTF.preload(TRUCK_MODEL_URL, false, false);

/** Truk (traktor GLB + chassis + muatan), di-instance; pose dihitung tiap frame. */
function Trucks({ trucks }: { trucks: Truck[] }) {
  const gltf = useGLTF(TRUCK_MODEL_URL, false, false) as unknown as GLTF;
  const parts = useMemo(() => truckModelFor(gltf).parts20, [gltf]);
  const chassis = useMemo(() => createChassisGeometry(), []);
  const mats = useMemo(() => ({ chassis: new THREE.MeshStandardMaterial({ color: '#2d3136', roughness: 0.7, metalness: 0.4 }) }), []);
  useEffect(() => () => { chassis.dispose(); mats.chassis.dispose(); }, [chassis, mats]);
  // Muatan: satu slot per truk (model realistis lapangan, CarriedContainer).
  const slots = useRef<LoadSlot[]>([]);

  const partRefs = useRef<(THREE.InstancedMesh | null)[]>([]);
  const chassisRef = useRef<THREE.InstancedMesh>(null);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), l: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), up: new THREE.Vector3(0, 1, 0), c: new THREE.Color() }), []);

  // Keadaan simulasi: dibuat ulang saat rencana truk berubah.
  const sim = useRef<{ src: Truck[]; list: SimTruck[]; t0: number } | null>(null);
  // Kecepatan simulasi yang sama dengan truk lapangan (slider HUD).
  const speed = useTraffic((s) => s.speed);

  useFrame((state, dtRaw) => {
    if (!trucks.length) return;
    const now = state.clock.elapsedTime;
    if (!sim.current || sim.current.src !== trucks) {
      sim.current = { src: trucks, list: trucks.map((tr, i) => newSimTruck(tr.cycle, now + i * SPAWN_GAP)), t0: now };
    }
    const dt = Math.min(dtRaw, 0.1);
    // Langkah kecil supaya jarak iring tetap terjaga walau frame lambat.
    for (let k = 0; k < 2; k++) stepSim(sim.current.list, dt / 2, now, speed);
    let n = 0;
    sim.current.list.forEach((p, k) => {
      const slot = slots.current[k];
      if (!p.active) {
        if (slot?.group) slot.group.visible = false;
        return;
      }
      const i = n++;
      tmp.p.set(p.x, 0.02, p.z);
      tmp.q.setFromAxisAngle(tmp.up, p.ry);
      tmp.m.compose(tmp.p, tmp.q, tmp.s);
      for (const mesh of partRefs.current) mesh?.setMatrixAt(i, tmp.m);
      chassisRef.current?.setMatrixAt(i, tmp.m);
      if (slot) {
        const no = p.load?.no ?? null;
        if (slot.no !== no) {
          slot.no = no;
          slot.set(p.load?.ctr ?? null);
        }
        if (slot.group) {
          slot.group.visible = !!p.load;
          if (p.load) slot.group.matrix.multiplyMatrices(tmp.m, tmp.l.makeTranslation(-loadBehind(p.load.size), 1.45 + BOX.height / 2, 0));
        }
      }
    });
    for (const mesh of [...partRefs.current, chassisRef.current]) {
      if (!mesh) continue;
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    }
    // Truk selalu bergerak: minta frame berikutnya.
    state.invalidate();
  });

  if (!trucks.length) return null;
  return (
    <group>
      {parts.map((part, i) => (
        <instancedMesh
          key={part.name}
          ref={(m) => { partRefs.current[i] = m; }}
          args={[part.geometry, part.material, CAP]}
          dispose={null}
          frustumCulled={false}
          castShadow
        />
      ))}
      <instancedMesh ref={chassisRef} args={[chassis, mats.chassis, CAP]} frustumCulled={false} castShadow />
      {trucks.map((_, k) => (
        <TruckLoad key={k} index={k} slots={slots} />
      ))}
    </group>
  );
}

type LoadSlot = { group: THREE.Group | null; no: string | null; set: (c: YardContainer | null) => void };

/**
 * Muatan satu truk: model realistis yang SAMA dengan tumpukan lapangan
 * (CarriedContainer: jenis, livery, nomor asli). Grup luarnya dipindah
 * Trucks tiap frame (matriks traktor × posisi di chassis); isinya hanya
 * berganti saat truk membawa kontainer lain.
 */
function TruckLoad({ index, slots }: { index: number; slots: { current: LoadSlot[] } }) {
  const [c, setC] = useState<YardContainer | null>(null);
  const group = useRef<THREE.Group>(null);
  useEffect(() => {
    const list = slots.current;
    list[index] = { group: group.current, no: null, set: setC };
    return () => {
      list[index] = { group: null, no: null, set: () => {} };
    };
  }, [index, slots]);
  return (
    <group ref={group} matrixAutoUpdate={false} visible={false}>
      {c && <CarriedContainer key={c.no} c={c} />}
    </group>
  );
}
