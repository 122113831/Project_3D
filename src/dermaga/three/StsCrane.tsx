'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Html, useGLTF } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { GLTF } from 'three-stdlib';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STS_MODEL_URL } from '@/lib/containerModel';
import type { YardContainer } from '@/lib/types';
import { CarriedContainer } from '@/components/three/CarriedContainer';
import { useEquipmentPanel } from '@/store/useEquipmentPanel';

/** Jarak kamera (m) di bawah mana crane yang bekerja dianimasikan. */
const WORK_VIEW = 700;
/** Lama satu siklus bongkar/muat (detik). */
const CYCLE_S = 36;
import { RAIL_SEA_OFFSET, type QuayFrame } from '../lib/layout';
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

/**
 * Crane STS dari aset GLB, berdiri di rel dermaga. Crane yang sedang
 * melayani kapal BEKERJA terus: troli berjalan di sepanjang boom dan spreader
 * turun-naik mengangkat kontainer (model realistis lapangan) antara kapal dan
 * lajur truk. Animasi memaksa render tiap frame, jadi hanya berjalan saat
 * kamera dalam jarak WORK_VIEW m (atau crane dipilih); di luar itu crane diam.
 */
export function StsCrane({
  code,
  meter,
  q,
  index,
  vesselDeckY,
  vesselZ,
  work = [],
}: {
  code: string;
  meter: number;
  q: QuayFrame;
  index: number;
  /** Y dunia muatan teratas kapal di depan crane & Z dunia garis tengahnya (null = tak ada kapal). */
  vesselDeckY: number | null;
  vesselZ: number | null;
  /** Kontainer yang diangkat bergiliran (kosong = crane tidak melayani kapal). */
  work?: YardContainer[];
}) {
  const gltf = useGLTF(STS_MODEL_URL, false, false) as unknown as GLTF;
  const model = useMemo(() => buildSts(gltf), [gltf]);
  // Crane yang kartunya sedang terbuka (klik crane = kartu ringkas alat).
  const active = useEquipmentPanel((s) => s.peek?.code === code || s.code === code);

  const ropeMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#2a2a2a', roughness: 0.6 }), []);
  const spreaderMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#e3b31f', roughness: 0.55, metalness: 0.3 }), []);
  useEffect(() => () => { ropeMat.dispose(); spreaderMat.dispose(); }, [ropeMat, spreaderMat]);
  const working = work.length > 0;
  // Kontainer di spreader: berganti tiap siklus (setState hanya saat berganti).
  const [cycleNo, setCycleNo] = useState(0);
  const lifted = working ? work[cycleNo % work.length] : null;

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
  // Titik ambil di kapal (lokal z, negatif = ke laut) dan titik letak di lajur truk.
  const shipZ = vesselZ !== null ? vesselZ - baseZ : model.trolleyZ;
  const shipY = vesselDeckY !== null ? vesselDeckY + 0.4 : 12;
  const truckZ = 9 + (index % 3) * 4.2;
  const truckY = 1.6 + 2.6;
  const ropeTop = model.trolleyBottom;
  const high = ropeTop - 7;

  const trolleyRef = useRef<THREE.Group>(null);
  const spreaderRef = useRef<THREE.Group>(null);
  const ropesRef = useRef<THREE.Mesh>(null);
  const carryRef = useRef<THREE.Group>(null);
  const camPos = useMemo(() => new THREE.Vector3(), []);
  const invalidate = useRef<(() => void) | null>(null);

  // t∈[0,1) satu siklus: turun di kapal, naik membawa kontainer, jalan ke
  // darat, turun ke truk, naik kosong, kembali ke laut.
  const poseAt = (t: number) => {
    const ease = (x: number) => x * x * (3 - 2 * x);
    let z = shipZ, y = high, carry = false;
    if (t < 0.2) { y = high + (shipY - high) * ease(t / 0.2); }
    else if (t < 0.3) { y = shipY + (high - shipY) * ease((t - 0.2) / 0.1); carry = true; }
    else if (t < 0.55) { z = shipZ + (truckZ - shipZ) * ease((t - 0.3) / 0.25); carry = true; }
    else if (t < 0.7) { z = truckZ; y = high + (truckY - high) * ease((t - 0.55) / 0.15); carry = true; }
    else if (t < 0.8) { z = truckZ; y = truckY + (high - truckY) * ease((t - 0.7) / 0.1); }
    else { z = truckZ + (shipZ - truckZ) * ease((t - 0.8) / 0.2); }
    return { z, y, carry };
  };

  const apply = (t: number | null) => {
    // null = pose diam: troli di posisi asli aset, spreader tergantung pendek.
    const { z, y, carry } = t === null ? { z: model.trolleyZ, y: high, carry: false } : poseAt(t);
    trolleyRef.current?.position.set(0, 0, z - model.trolleyZ);
    spreaderRef.current?.position.set(0, y, z);
    const r = ropesRef.current;
    if (r) {
      r.position.set(0, (ropeTop + y) / 2, z);
      r.scale.set(1, Math.max(0.1, ropeTop - y), 1);
    }
    if (carryRef.current) carryRef.current.visible = carry;
  };

  const groupRef = useRef<THREE.Group>(null);
  const animating = useRef(false);
  useFrame((state) => {
    invalidate.current = state.invalidate;
    let run = active;
    if (!run && working && groupRef.current) {
      groupRef.current.getWorldPosition(camPos);
      run = state.camera.position.distanceTo(camPos) < WORK_VIEW;
    }
    if (!run) {
      if (animating.current) {
        animating.current = false;
        apply(null);
      }
      return;
    }
    animating.current = true;
    const t = (state.clock.elapsedTime + index * 7) / CYCLE_S;
    const n = Math.floor(t);
    if (n !== cycleNo) setCycleNo(n);
    apply(t - n);
    state.invalidate();
  });
  // Saat tidak dipilih (lagi), kembali ke pose diam.
  useEffect(() => {
    if (!active && !working) {
      apply(null);
      invalidate.current?.();
    }
  }, [active, working]); // eslint-disable-line react-hooks/exhaustive-deps

  // Kartu ringkas di samping puncak crane (sama dengan alat lapangan).
  const peek = () => {
    const p = groupRef.current ? groupRef.current.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(q.x(meter), 0, baseZ);
    useDermaga.getState().pick(null);
    useEquipmentPanel.getState().peekAt(code, 'STS crane', { x: p.x, y: HEIGHT - 6, z: p.z + 2 });
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return; // seret = orbit, bukan klik
    e.stopPropagation();
    peek();
  };

  return (
    <group ref={groupRef} position={[q.x(meter), 0.2, baseZ]}>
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
      <group ref={spreaderRef}>
        <mesh material={spreaderMat} castShadow>
          <boxGeometry args={[12.4, 0.8, 2.7]} />
        </mesh>
        {/* Kontainer tergantung di bawah spreader: model realistis lapangan. */}
        <group ref={carryRef} position={[0, -0.4 - 1.3, 0]} visible={false}>
          {lifted && <CarriedContainer key={lifted.no} c={lifted} />}
        </group>
      </group>
      <Html position={[0, HEIGHT + 5, 2]} center zIndexRange={[4, 0]}>
        <button
          type="button"
          onClick={peek}
          title={`${code}: plan vs done`}
          aria-pressed={active}
          className={`pointer-events-auto flex cursor-pointer select-none items-center gap-1 whitespace-nowrap rounded-md border bg-slate-950/80 px-1.5 py-0.5 text-[11px] leading-none text-slate-100 shadow-lg hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-amber-300 ${active ? 'border-amber-300' : 'border-amber-300/40 hover:border-amber-300'}`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden />
          <span className="font-bold tracking-wide">{code}</span>
          <span className="text-[10px] text-slate-400">STS</span>
        </button>
      </Html>
    </group>
  );
}
