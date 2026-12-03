'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { BOX } from '@/lib/constants';
import { isoFor } from '@/lib/containerCode';
import type { ModelPart } from '@/lib/containerModel';
import { liveryKey, type Livery } from '@/lib/livery';
import { ensureModel, onModelBuilt, whenQuiet } from '@/lib/modelWarmup';
import { colorFor } from '@/lib/palette';
import { isOpenTop, realisticContainerModel } from '@/lib/realisticContainer';
import { realisticReeferModel } from '@/lib/realisticReefer';
import { realisticTankModel } from '@/lib/realisticTank';
import type { YardContainer } from '@/lib/types';
import { useCodedGeometry } from '@/components/three/useCodedGeometry';
import { useLivery } from '@/store/useLivery';
import { useYard } from '@/store/useYard';
import { corrugationTexture } from './textures';

/** Satu kontainer dek yang sudah ditempatkan (lokal kapal, y relatif muka air). */
export type DeckBox = { x: number; y: number; z: number; len: number; h: number; color: string; ctr: YardContainer };

/**
 * Jarak kamera → kapal untuk berganti level: dekat = model realistis seperti
 * di lapangan, jauh = kotak berwarna livery. Ada celah (histeresis) supaya
 * tidak berkedip saat kamera tepat di batas.
 */
const NEAR_IN = 380;
const NEAR_OUT = 440;
/** Model kapal dibangun SETELAH model lapangan (antrean modelWarmup diurut prioritas). */
const LOW_PRIORITY = () => 1e9;

type Kind = 'gp' | 'reefer' | 'tank';
type Group = { key: string; kind: Kind; size: 20 | 40; livery: Livery | null; openTop: boolean; items: DeckBox[] };

const kindOf = (c: YardContainer): Kind => (c.type === 'tank' ? 'tank' : c.status === 'reefer' ? 'reefer' : 'gp');

/**
 * Kontainer dek kapal dengan model REALISTIS yang sama dengan lapangan
 * (realisticContainerModel / Reefer / Tank: cat livery, logo, nomor asli di
 * badan). Kode lapangan tidak diubah: pembuat model, antrean pembangunan
 * bertahap (modelWarmup), dan geometri bernomor dipakai apa adanya, dengan
 * kunci cache yang sama — livery yang sudah dibangun untuk lapangan tidak
 * dibangun lagi.
 *
 * Level jauh (dan pengganti selama model belum jadi) adalah kotak berwarna
 * livery; kotak itu juga yang menerima klik (raycast murah), di level mana pun.
 */
export function DeckContainers({
  boxes,
  onPick,
  renderOrder = 0,
}: {
  boxes: DeckBox[];
  onPick: (c: YardContainer) => void;
  /** Urutan gambar; kontainer palka (di bawah tanah lapangan) memakai SUNKEN. */
  renderOrder?: number;
}) {
  const resolve = useLivery((s) => s.resolve);
  const colorMode = useYard((s) => s.colorMode);
  const variant = colorMode === 'none' ? 'plain' : 'tint';
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);

  // --- level jauh: kotak ---
  const far = useMemo(() => {
    if (!boxes.length) return null;
    const g = new THREE.BoxGeometry(1, 1, BOX.width);
    const m = new THREE.MeshStandardMaterial({ map: corrugationTexture(), roughness: 0.75, metalness: 0.1 });
    const mesh = new THREE.InstancedMesh(g, m, boxes.length);
    const mtx = new THREE.Matrix4();
    const col = new THREE.Color();
    boxes.forEach((b, i) => {
      mtx.makeScale(b.len, b.h, 1).setPosition(b.x, b.y, b.z);
      mesh.setMatrixAt(i, mtx);
      mesh.setColorAt(i, col.set(b.color));
    });
    mesh.computeBoundingSphere();
    mesh.renderOrder = renderOrder;
    return mesh;
  }, [boxes, renderOrder]);
  useEffect(
    () => () => {
      if (!far) return;
      far.geometry.dispose();
      (far.material as THREE.Material).dispose();
      far.dispose();
    },
    [far],
  );

  // --- level dekat: kelompok (jenis, ukuran, livery), seperti Blocks di lapangan ---
  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const b of boxes) {
      const c = b.ctr;
      const kind = kindOf(c);
      const size: 20 | 40 = kind === 'tank' ? 20 : c.size === 40 ? 40 : 20;
      const found = resolve(c);
      const livery = kind === 'tank' ? (found?.model === 'TANK' ? found : null) : found;
      const openTop = kind === 'gp' && isOpenTop(c);
      const key = `${kind}${size}${openTop ? 'ot' : ''}|${livery?.code ?? ''}`;
      const g = map.get(key);
      if (g) g.items.push(b);
      else map.set(key, { key, kind, size, livery, openTop, items: [b] });
    }
    return [...map.values()];
  }, [boxes, resolve]);

  // Model dibangun bertahap; render ulang tiap kali satu selesai.
  const [, bump] = useState(0);
  useEffect(() => onModelBuilt(() => bump((n) => n + 1)), []);

  const partsFor = (g: Group): ModelPart[] | null => {
    if (g.kind === 'tank') {
      if (!g.livery) return null; // tank tanpa livery tank: tetap kotak
      const liv = g.livery;
      const build = () => realisticTankModel(variant, liv);
      return ensureModel(`tank|${variant}|${liveryKey(liv)}`, build, LOW_PRIORITY) ? build().parts20 : null;
    }
    const liv = g.livery ?? undefined;
    const build = () => (g.kind === 'gp' ? realisticContainerModel(variant, liv, 'yard', g.openTop) : realisticReeferModel(variant, liv));
    const key = `${g.kind}|${variant}|${liv ? liveryKey(liv) : '-'}|${g.openTop}`;
    if (!ensureModel(key, build, LOW_PRIORITY)) return null;
    const model = build();
    return g.size === 40 ? model.parts40 : model.parts20;
  };
  const layers = groups.map((g) => ({ g, parts: partsFor(g) }));
  const allReady = layers.every((l) => l.parts !== null || (l.g.kind === 'tank' && !l.g.livery));
  const partsSig = layers.map((l) => (l.parts ? l.parts.map((p) => p.material.uuid).join(',') : '-')).join('|');

  // Kompilasi shader + unggah tekstur level dekat SEBELUM boleh tampil, di
  // waktu kamera diam — pola yang sama dengan lapangan (macet GPU saat zoom).
  const nearRef = useRef<THREE.Group>(null);
  const [warm, setWarm] = useState<string | null>(null);
  useEffect(() => {
    const group = nearRef.current;
    if (!allReady || !group || !layers.length) return;
    let cancelled = false;
    void (async () => {
      await whenQuiet();
      if (cancelled) return;
      try {
        await gl.compileAsync(group, camera, scene);
      } catch {
        // tidak fatal: dikompilasi saat pertama digambar
      }
      const textures = new Set<THREE.Texture>();
      for (const l of layers) for (const p of l.parts ?? []) {
        for (const v of Object.values(p.material as unknown as Record<string, unknown>)) if (v instanceof THREE.Texture) textures.add(v);
      }
      for (const t of textures) {
        if (cancelled) return;
        await whenQuiet();
        gl.initTexture(t);
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }
      if (!cancelled) {
        setWarm(partsSig);
        invalidate();
      }
    })();
    return () => {
      cancelled = true;
    };
    // partsSig mewakili `layers` (array baru tiap render).
  }, [allReady, partsSig, gl, camera, scene, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps

  const nearReady = allReady && warm === partsSig;

  // Ganti level menurut jarak kamera ke pusat kontainer (bukan tiap frame
  // setState: hanya saat melewati ambang).
  const anchor = useRef<THREE.Group>(null);
  const [near, setNear] = useState(false);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera: cam }) => {
    const a = anchor.current;
    if (!a || !far) return;
    if (!far.boundingSphere) far.computeBoundingSphere();
    tmp.copy(far.boundingSphere!.center).applyMatrix4(a.matrixWorld);
    const d = cam.position.distanceTo(tmp);
    if (!near && d < NEAR_IN) setNear(true);
    else if (near && d > NEAR_OUT) setNear(false);
  });

  const showNear = near && nearReady;
  // Kotak tetap di scene untuk klik; saat level dekat tampak, materialnya
  // tidak digambar (raycast tetap mengenai kotaknya).
  useEffect(() => {
    if (!far) return;
    (far.material as THREE.Material).visible = !showNear;
    invalidate();
  }, [far, showNear, invalidate]);

  if (!far) return null;
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5 || e.instanceId === undefined) return;
    const b = boxes[e.instanceId];
    if (!b) return;
    e.stopPropagation();
    onPick(b.ctr);
  };

  return (
    <group ref={anchor}>
      <primitive object={far} onClick={onClick} />
      {/* Level dekat dipasang begitu modelnya ada (supaya bisa dikompilasi di
          latar), tapi baru terlihat setelah hangat dan kamera dekat. */}
      <group ref={nearRef} visible={showNear}>
        {layers.map(({ g, parts }) =>
          (parts ?? []).map((p) => (
            <RealLayer
              key={`${g.key}|${p.name}`}
              part={p}
              items={g.items}
              colorMode={colorMode}
              bodyPaint={g.livery?.bodyColor}
              renderOrder={renderOrder}
            />
          )),
        )}
      </group>
    </group>
  );
}

/** Satu bagian model realistis untuk satu kelompok kontainer (instanced). */
function RealLayer({
  part,
  items,
  colorMode,
  bodyPaint,
  renderOrder,
}: {
  renderOrder: number;
  part: ModelPart;
  items: DeckBox[];
  colorMode: ReturnType<typeof useYard.getState>['colorMode'];
  bodyPaint?: string;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  // Nomor kontainer asli di badan: atribut instance, seperti di lapangan.
  const codes = useMemo(
    () => (part.material.userData.containerCode ? items.map((b) => ({ no: b.ctr.no, iso: isoFor(b.ctr) })) : null),
    [part, items],
  );
  const geometry = useCodedGeometry(part.geometry, codes);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    items.forEach((b, i) => {
      // Model ternormal ke kotak ISO (panjang 20/40ft, tinggi 2,59 m): high cube
      // direntangkan ke 2,90 m; panjang mengikuti sel bila sel lebih sempit.
      const nominal = b.ctr.type !== 'tank' && b.ctr.size === 40 ? BOX.len40 : BOX.len20;
      m.makeScale(b.len / nominal, b.h / BOX.height, 1).setPosition(b.x, b.y, b.z);
      mesh.setMatrixAt(i, m);
      // Sama dengan lapangan: tanpa pewarnaan = cat model sendiri (putih
      // sebagai pengali); dengan pewarnaan = warna mode yang dipilih.
      c.set(colorMode === 'none' ? '#ffffff' : colorFor(b.ctr, colorMode, 'real', bodyPaint));
      mesh.setColorAt(i, c);
    });
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [items, geometry, colorMode, bodyPaint, invalidate]);

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, part.material, items.length]}
      // Geometri & material milik bersama (cache model lapangan): jangan dibuang.
      dispose={null}
      renderOrder={renderOrder}
      // Ribuan segitiga per instance: klik ditangani kotak level jauh.
      raycast={() => null}
    />
  );
}
