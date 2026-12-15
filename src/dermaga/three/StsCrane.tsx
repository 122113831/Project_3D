'use client';

import { useEffect, useMemo, useRef } from 'react';
import { Html, useGLTF } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { GLTF } from 'three-stdlib';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STS_MODEL_URL } from '@/lib/containerModel';
import type { YardContainer } from '@/lib/types';
import { CarriedContainer } from '@/components/three/CarriedContainer';
import { useEquipmentPanel } from '@/store/useEquipmentPanel';
import { EquipmentStatusBadge } from '@/components/hud/EquipmentStatusBadge';

import { RAIL_SEA_OFFSET, type QuayFrame } from '../lib/layout';
import { sampleSts, stsPlan, type StsEvent, type StsPoint, type StsPose, type StsSeg } from '../lib/stsMove';

/** Jarak kamera (m) di bawah mana crane yang bekerja dianimasikan. */
const WORK_VIEW = 700;
import { useDermaga } from '../store/useDermaga';

/**
 * Aset STS crane (public/models/sts_crane.glb), DIUKUR dari berkasnya
 * (scratch: sts-measure). Satuan meter, tapi titik nolnya tidak di rel:
 *
 *   - roda di y = 38,64 (titik terbawah model);
 *   - rel laut di z = -53,5, rel darat di z = -84,1 → gauge 30,6 m, sama
 *     dengan RAIL_GAUGE dermaga;
 *   - lebar portal di sepanjang rel: x 0..26,9, pusat 13,43;
 *   - boom menjulur ke +Z (56,6 m dari rel laut), backreach ke -Z;
 *   - troli + kabin: gugus kecil di bawah boom, z -29..-19, y 69..77,5.
 *
 * Ditransformasi sekali: rel laut ke titik nol, roda ke y = 0, lalu diputar
 * 180° supaya boom menjulur ke laut (-Z dunia) dan rel darat di +30,6.
 */
const ORIGIN = new THREE.Vector3(13.43, 38.64, -53.5);
const inTrolley = (v: THREE.Vector3) => v.z > -29 && v.z < -19 && v.y > 69 && v.y < 77.5;
/** Tinggi total (untuk papan nama) di atas roda. */
const HEIGHT = 103.3 - 38.64;

type Piece = { geometry: THREE.BufferGeometry; material: THREE.Material };
type StsModel = { frame: Piece[]; trolley: Piece[]; trolleyZ: number; trolleyBottom: number };

const cache = new WeakMap<object, StsModel>();

/**
 * Pecah aset jadi rangka statis + troli yang bisa digeser di sepanjang boom,
 * per material, dengan transform yang sudah dipanggang. Dibuat sekali per
 * berkas dan dipakai bersama semua crane (geometri & material bersama).
 */
function buildSts(gltf: GLTF): StsModel {
  const hit = cache.get(gltf);
  if (hit) return hit;
  gltf.scene.updateMatrixWorld(true);
  const place = new THREE.Matrix4()
    .makeRotationY(Math.PI)
    .multiply(new THREE.Matrix4().makeTranslation(-ORIGIN.x, -ORIGIN.y, -ORIGIN.z));
  const byMat = new Map<THREE.Material, { frame: THREE.BufferGeometry[]; trolley: THREE.BufferGeometry[] }>();
  const v = new THREE.Vector3();
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    const pos = src.attributes.position as THREE.BufferAttribute;
    // Pisahkan segitiga troli (diuji di koordinat model, sebelum dipindah).
    const tri = pos.count / 3;
    const keepT: number[] = [], keepF: number[] = [];
    for (let t = 0; t < tri; t++) {
      let all = true;
      for (let k = 0; k < 3; k++) {
        v.fromBufferAttribute(pos, t * 3 + k).applyMatrix4(mesh.matrixWorld);
        if (!inTrolley(v)) all = false;
      }
      (all ? keepT : keepF).push(t);
    }
    const pick = (tris: number[]) => {
      const g = new THREE.BufferGeometry();
      for (const name of ['position', 'normal'] as const) {
        const a = src.attributes[name] as THREE.BufferAttribute | undefined;
        if (!a) continue;
        const out = new Float32Array(tris.length * 3 * a.itemSize);
        tris.forEach((t, i) => {
          for (let k = 0; k < 3 * a.itemSize; k++) out[i * 3 * a.itemSize + k] = a.array[t * 3 * a.itemSize + k] as number;
        });
        g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
      }
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(place, mesh.matrixWorld));
      if (!g.attributes.normal) g.computeVertexNormals();
      return g;
    };
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
    const slot = byMat.get(mat) ?? { frame: [], trolley: [] };
    if (keepF.length) slot.frame.push(pick(keepF));
    if (keepT.length) slot.trolley.push(pick(keepT));
    byMat.set(mat, slot);
    src.dispose();
  });
  const frame: Piece[] = [];
  const trolley: Piece[] = [];
  for (const [m, s] of byMat) {
    // Material disalin: aset yang sama dipakai editor/lapangan dengan material aslinya.
    const material = m.clone();
    if (s.frame.length) frame.push({ geometry: mergeGeometries(s.frame, false)!, material });
    if (s.trolley.length) trolley.push({ geometry: mergeGeometries(s.trolley, false)!, material });
  }
  const tb = new THREE.Box3();
  for (const p of trolley) {
    p.geometry.computeBoundingBox();
    tb.union(p.geometry.boundingBox!);
  }
  const model = { frame, trolley, trolleyZ: (tb.min.z + tb.max.z) / 2, trolleyBottom: tb.min.y };
  cache.set(gltf, model);
  return model;
}

useGLTF.preload(STS_MODEL_URL, false, false);

/** Pekerjaan crane yang sedang diputar, dengan titik ambil/letak di koordinat crane. */
export type StsLiveJob = {
  id: string;
  act: 'discharge' | 'load' | 'shiftingVessel';
  ctr: YardContainer;
  /** Titik di kapal: tujuan (load, shiftingVessel) atau asal (discharge). */
  ship: StsPoint;
  /** shiftingVessel: asal di kapal. */
  shipFrom?: StsPoint;
  /** > 1 = lebih cepat (antrean panjang). */
  speed: number;
};

/**
 * Crane STS dari aset GLB, berdiri di rel dermaga. Bergerak HANYA dari pesan
 * TOS (MQTT discharge / load / shiftingVessel, lewat useStsLive): gantry
 * berjalan ke bay kontainer, troli dan spreader mengangkatnya antara kapal dan
 * lajur truk, lalu crane diam di bay itu sampai pesan berikutnya. Tanpa pesan
 * crane diam (simulasi dari rencana dihapus atas permintaan pengguna).
 *
 * Kejadian angkat/letak dan selesai dijadwalkan dengan timer, bukan per
 * frame: isi kapal tetap berubah tepat waktu walau crane di luar layar
 * (frameloop "demand" tidak menggambar apa pun di sana). Gambar hanya
 * dianimasikan bila kamera dalam jarak WORK_VIEW m atau crane dipilih.
 */
export function StsCrane({
  code,
  homeX,
  q,
  index,
  job,
  onEvent,
  onDone,
}: {
  code: string;
  /** X dunia tempat crane berdiri sebelum pesan pertama. */
  homeX: number;
  q: QuayFrame;
  index: number;
  job: StsLiveJob | null;
  onEvent: (id: string, e: StsEvent) => void;
  onDone: (id: string) => void;
}) {
  const gltf = useGLTF(STS_MODEL_URL, false, false) as unknown as GLTF;
  const model = useMemo(() => buildSts(gltf), [gltf]);
  // Crane yang kartunya sedang terbuka (klik crane = kartu ringkas alat).
  const active = useEquipmentPanel((s) => s.peek?.code === code || s.code === code);
  const invalidate = useThree((s) => s.invalidate);

  const ropeMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#2a2a2a', roughness: 0.6 }), []);
  const spreaderMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#e3b31f', roughness: 0.55, metalness: 0.3 }), []);
  useEffect(() => () => { ropeMat.dispose(); spreaderMat.dispose(); }, [ropeMat, spreaderMat]);

  // Empat tali: satu geometri setinggi 1, diskala-Y tiap frame.
  const ropeGeo = useMemo(() => {
    const p: THREE.BufferGeometry[] = [];
    for (const x of [-4, 4]) for (const z of [-1, 1]) p.push(new THREE.BoxGeometry(0.12, 1, 0.12).translate(x, 0, z));
    const g = mergeGeometries(p, false)!;
    p.forEach((x) => x.dispose());
    return g;
  }, []);
  useEffect(() => () => ropeGeo.dispose(), [ropeGeo]);

  const baseZ = q.edgeZ + RAIL_SEA_OFFSET;
  const ropeTop = model.trolleyBottom;
  const geo = useMemo(
    () => ({ high: ropeTop - 7, truckZ: 9 + (index % 3) * 4.2, truckY: 1.6 + 2.6 }),
    [ropeTop, index],
  );

  const groupRef = useRef<THREE.Group>(null);
  const trolleyRef = useRef<THREE.Group>(null);
  const spreaderRef = useRef<THREE.Group>(null);
  const ropesRef = useRef<THREE.Mesh>(null);
  const carryRef = useRef<THREE.Group>(null);
  const camPos = useMemo(() => new THREE.Vector3(), []);

  /** Pose terakhir: crane tetap di bay terakhirnya sesudah bekerja. */
  const pose = useRef<StsPose | null>(null);
  const run = useRef<{ id: string; start: number; from: StsPose; segs: StsSeg[] } | null>(null);

  const apply = (p: StsPose) => {
    groupRef.current?.position.setX(p.gx);
    trolleyRef.current?.position.set(0, 0, p.tz - model.trolleyZ);
    spreaderRef.current?.position.set(0, p.sy, p.tz);
    const r = ropesRef.current;
    if (r) {
      r.position.set(0, (ropeTop + p.sy) / 2, p.tz);
      r.scale.set(1, Math.max(0.1, ropeTop - p.sy), 1);
    }
    if (carryRef.current) carryRef.current.visible = p.carry;
  };

  // Belum pernah bekerja: ikut posisi rumahnya (data dermaga bisa berubah).
  // Sesudah bekerja crane tetap di bay terakhirnya.
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) return;
    pose.current = { gx: homeX, tz: model.trolleyZ, sy: geo.high, carry: false };
    apply(pose.current);
    invalidate();
  }, [homeX, model.trolleyZ, geo.high]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pekerjaan baru: rencana gerak + timer untuk angkat / letak / selesai.
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const jobId = job?.id ?? null;
  useEffect(() => {
    if (!job) return;
    const from: StsPose = { ...(pose.current ?? { gx: homeX, tz: model.trolleyZ, sy: geo.high }), carry: false };
    const segs = stsPlan(job.act, from, geo, job.ship, job.shipFrom, job.speed);
    run.current = { id: job.id, start: performance.now(), from, segs };
    moved.current = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let t = 0;
    for (const s of segs) {
      t += s.dur;
      if (s.event) {
        const ev = s.event;
        timers.push(setTimeout(() => onEventRef.current(job.id, ev), t * 1000));
      }
    }
    timers.push(
      setTimeout(() => {
        pose.current = sampleSts(from, segs, Infinity).pose;
        run.current = null;
        apply(pose.current);
        invalidate();
        onDoneRef.current(job.id);
      }, t * 1000 + 30),
    );
    invalidate();
    return () => {
      // Dibatalkan (unmount / StrictMode): simpan pose saat ini, mulai ulang nanti.
      if (run.current?.id === job.id) pose.current = sampleSts(from, segs, (performance.now() - run.current.start) / 1000).pose;
      run.current = null;
      timers.forEach(clearTimeout);
    };
  }, [jobId]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((state) => {
    const r = run.current;
    if (!r) return;
    const p = sampleSts(r.from, r.segs, (performance.now() - r.start) / 1000).pose;
    pose.current = p;
    apply(p);
    let near = active;
    if (!near && groupRef.current) {
      groupRef.current.getWorldPosition(camPos);
      near = state.camera.position.distanceTo(camPos) < WORK_VIEW;
    }
    if (near) state.invalidate();
  });

  // Kartu ringkas di samping puncak crane (sama dengan alat lapangan).
  const peek = () => {
    const p = groupRef.current ? groupRef.current.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(homeX, 0, baseZ);
    useDermaga.getState().pick(null);
    useEquipmentPanel.getState().peekAt(code, 'STS crane', { x: p.x, y: HEIGHT - 6, z: p.z + 2 });
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return; // seret = orbit, bukan klik
    e.stopPropagation();
    peek();
  };

  return (
    <group ref={groupRef} position={[homeX, 0.2, baseZ]}>
      <group onClick={onClick}>
        {model.frame.map((p, i) => (
          <mesh key={i} geometry={p.geometry} material={p.material} castShadow />
        ))}
      </group>
      <group ref={trolleyRef}>
        {model.trolley.map((p, i) => (
          <mesh key={i} geometry={p.geometry} material={p.material} castShadow />
        ))}
      </group>
      <mesh ref={ropesRef} geometry={ropeGeo} material={ropeMat} />
      <group ref={spreaderRef} position={[0, geo.high, model.trolleyZ]}>
        <mesh material={spreaderMat} castShadow>
          <boxGeometry args={[12.4, 0.8, 2.7]} />
        </mesh>
        {/* Kontainer tergantung di bawah spreader: model realistis lapangan. */}
        <group ref={carryRef} position={[0, -0.4 - 1.3, 0]} visible={false}>
          {job && <CarriedContainer key={job.ctr.no} c={job.ctr} />}
        </group>
      </group>
      <Html position={[0, HEIGHT + 5, 2]} center zIndexRange={[4, 0]}>
        <button
          type="button"
          onClick={peek}
          title={`${code}: plan vs done${job ? ` · ${job.act} ${job.ctr.no}` : ''}`}
          aria-pressed={active}
          className={`pointer-events-auto flex cursor-pointer select-none items-center gap-1 whitespace-nowrap rounded-md border bg-slate-950/80 px-1.5 py-0.5 text-[11px] leading-none text-slate-100 shadow-lg hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-amber-300 ${active ? 'border-amber-300' : 'border-amber-300/40 hover:border-amber-300'}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${job ? 'animate-pulse bg-sky-400' : 'bg-amber-400'}`} aria-hidden />
          <span className="font-bold tracking-wide">{code}</span>
          <span className="text-[10px] text-slate-400">STS</span>
          <EquipmentStatusBadge code={code} />
        </button>
      </Html>
    </group>
  );
}
