'use client';

import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { WATER_Y, type QuayFrame } from '../lib/layout';
import { LID, LID_Y, SHORE_Y, SUNKEN } from './order';
import { waterNormalTexture } from './textures';
import { setHoles } from './holes';
import { useDermaga } from '../store/useDermaga';

/** Seberapa jauh laut digambar dari muka dermaga (m). Kabut menelan sisanya. */
const SEA_DEPTH = 2600;
const SEA_HALF_WIDTH = 2600;

/**
 * Laut: bidang air opak dengan riak dari peta normal yang bergeser pelan,
 * tanggul batu (revetment) di kiri-kanan dermaga, dan tutup kedalaman yang
 * menahan tanah lapangan supaya tidak menutup air (lihat order.ts).
 */
export function Sea({ q, quayX0, quayX1 }: { q: QuayFrame; quayX0: number; quayX1: number }) {
  const cx = (quayX0 + quayX1) / 2;
  const normal = useMemo(() => {
    const t = waterNormalTexture().clone();
    t.repeat.set(SEA_HALF_WIDTH / 45, SEA_DEPTH / 45);
    t.needsUpdate = true;
    return t;
  }, []);

  const water = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#1d4a57',
        // Kekasaran agak tinggi: riak peta normal yang terlalu mengilap
        // berkilau jadi garis-garis putih di dekat cakrawala.
        roughness: 0.3,
        metalness: 0.15,
        normalMap: normal,
        normalScale: new THREE.Vector2(0.4, 0.4),
      }),
    [normal],
  );
  const lid = useMemo(() => new THREE.MeshBasicMaterial({ colorWrite: false }), []);
  // Palka terbuka: air di dalam palka dibuang (shader), supaya lantai palka
  // terlihat — lihat holes.ts.
  const waterHoles = useDermaga((s) => s.waterHoles);
  useEffect(() => {
    setHoles(water, Object.values(waterHoles).flat());
  }, [water, waterHoles]);
  const rock = useMemo(() => new THREE.MeshStandardMaterial({ color: '#6f6a5f', roughness: 0.95, flatShading: true }), []);

  // Tanggul batu: lereng kasar dari tepi tanah ke bawah air, di luar dermaga.
  const revetment = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    const spans: [number, number][] = [
      [cx - SEA_HALF_WIDTH, quayX0],
      [quayX1, cx + SEA_HALF_WIDTH],
    ];
    for (const [a, b] of spans) {
      if (b - a < 1) continue;
      const run = 9;
      const drop = SHORE_Y - (WATER_Y - 1.2);
      const g = new THREE.PlaneGeometry(b - a, run, Math.ceil((b - a) / 3), 4);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        // v = 0 di tepi darat (atas), 1 di kaki lereng di bawah air. Urutan
        // ini menjaga muka depan bidang tetap menghadap ke atas-laut.
        const x = p.getX(i);
        const v = (p.getY(i) + run / 2) / run;
        // Benjolan deterministik supaya terlihat seperti tumpukan batu; tepi
        // atas dibiarkan rata supaya bertemu tanah tanpa celah.
        const bump = v > 0.05 ? Math.sin(x * 1.7) * Math.cos(v * 14) * 0.35 + Math.sin(x * 0.53 + v * 5) * 0.25 : 0;
        p.setXYZ(i, x + (a + b) / 2, SHORE_Y - v * drop + bump, q.edgeZ - v * run);
      }
      g.computeVertexNormals();
      parts.push(g);
    }
    return parts;
  }, [cx, quayX0, quayX1, q.edgeZ]);

  useEffect(
    () => () => {
      water.dispose();
      lid.dispose();
      rock.dispose();
      normal.dispose();
      revetment.forEach((g) => g.dispose());
    },
    [water, lid, rock, normal, revetment],
  );

  // Riak bergeser hanya pada frame yang memang digambar (frameloop "demand"):
  // tidak ada render terus-menerus hanya demi air.
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    normal.offset.set(t * 0.004, t * 0.0065);
  });

  const zMid = q.edgeZ - SEA_DEPTH / 2;
  return (
    <group>
      <mesh material={water} renderOrder={SUNKEN} rotation-x={-Math.PI / 2} position={[cx, WATER_Y, zMid]} receiveShadow>
        <planeGeometry args={[SEA_HALF_WIDTH * 2, SEA_DEPTH]} />
      </mesh>
      {revetment.map((g, i) => (
        <mesh key={i} geometry={g} material={rock} renderOrder={SUNKEN} />
      ))}
      {/* Tutup kedalaman: sedikit di atas tanah lapangan, hanya di atas laut. */}
      <mesh material={lid} renderOrder={LID} rotation-x={-Math.PI / 2} position={[cx, LID_Y, zMid]}>
        <planeGeometry args={[SEA_HALF_WIDTH * 2, SEA_DEPTH]} />
      </mesh>
    </group>
  );
}
