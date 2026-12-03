'use client';

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RAIL_GAUGE, RAIL_SEA_OFFSET, WATER_Y, type QuayFrame } from '../lib/layout';
import type { Berth } from '../lib/types';
import { SUNKEN } from './order';
import { concreteTexture, nameTexture, quayWallTexture } from './textures';

// Di bawah ubin jalan editor (y 0,017), supaya penghubung jalan ke dermaga
// yang dipasang di editor tampak di atas lantai dermaga.
const DECK_TOP = 0.005;
const SLAB = 1.6;

/** Kotak yang sudah digeser ke tempatnya (untuk digabung jadi satu geometri). */
function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function cyl(r: number, h: number, x: number, y: number, z: number, seg = 10) {
  const g = new THREE.CylinderGeometry(r, r, h, seg);
  g.translate(x, y, z);
  return g;
}

/** UV planar atas (XZ dunia / ubin) supaya beton tidak tertarik di slab panjang. */
function planarUv(g: THREE.BufferGeometry, tile: number) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = p.getX(i) / tile;
    uv[i * 2 + 1] = p.getZ(i) / tile;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const merge = (parts: THREE.BufferGeometry[]) => {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false)!;
  parts.forEach((p) => p.dispose());
  return g;
};

/**
 * Lantai dermaga (apron) lengkap: slab beton, muka dinding ke air, fender,
 * bollard, rel crane STS, marka lajur, tanda meter dan nomor dermaga, serta
 * menara lampu. Semua statis dan digabung per material — beberapa draw call
 * untuk seluruh dermaga.
 */
export function Quay({ q, berths, x0, x1 }: { q: QuayFrame; berths: readonly Berth[]; x0: number; x1: number }) {
  const len = x1 - x0;
  const cx = (x0 + x1) / 2;
  const width = q.landZ - q.edgeZ;
  const zc = (q.edgeZ + q.landZ) / 2;

  const geo = useMemo(() => {
    // --- slab beton ---
    const deck = box(len, SLAB, width, cx, DECK_TOP - SLAB / 2, zc);
    planarUv(deck, 20);

    // --- muka dinding ke laut (di bawah tanah: SUNKEN) ---
    const wallH = DECK_TOP - (WATER_Y - 2.5);
    const wall = new THREE.PlaneGeometry(len, wallH);
    wall.rotateY(Math.PI); // menghadap -Z (laut)
    wall.translate(cx, DECK_TOP - wallH / 2, q.edgeZ - 0.001);
    const uvw = wall.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uvw.count; i++) uvw.setX(i, uvw.getX(i) * (len / 12));

    // --- bibir dermaga (cope) dicat kuning-putih, sedikit menonjol ---
    const cope = box(len, 0.35, 0.9, cx, DECK_TOP + 0.17, q.edgeZ + 0.45);

    // --- fender sel tiap 15 m (karet hitam + panel depan) ---
    const fenders: THREE.BufferGeometry[] = [];
    const bollards: THREE.BufferGeometry[] = [];
    for (let x = x0 + 7.5; x < x1; x += 15) {
      fenders.push(box(2.0, 2.6, 1.4, x, WATER_Y + 1.6, q.edgeZ - 0.7));
      fenders.push(box(3.2, 3.4, 0.35, x, WATER_Y + 1.6, q.edgeZ - 1.55));
    }
    for (let x = x0 + 15; x < x1; x += 15) {
      // Bollard: alas, tiang, kepala melebar.
      bollards.push(cyl(0.55, 0.12, x, DECK_TOP + 0.06, q.edgeZ + 1.4, 12));
      bollards.push(cyl(0.32, 0.75, x, DECK_TOP + 0.45, q.edgeZ + 1.4, 12));
      bollards.push(cyl(0.45, 0.16, x, DECK_TOP + 0.88, q.edgeZ + 1.4, 12));
    }

    // --- rel crane: alur beton lebih gelap + rel baja ---
    const railZ = [q.edgeZ + RAIL_SEA_OFFSET, q.edgeZ + RAIL_SEA_OFFSET + RAIL_GAUGE];
    const rails = railZ.map((z) => box(len, 0.16, 0.18, cx, DECK_TOP + 0.08, z));
    const trench = railZ.map((z) => box(len, 0.02, 1.4, cx, DECK_TOP + 0.005, z));

    // --- marka: lajur truk di bawah crane (putih putus-putus) + batas kuning ---
    const white: THREE.BufferGeometry[] = [];
    const yellow: THREE.BufferGeometry[] = [];
    for (const z of railZ) {
      yellow.push(box(len, 0.02, 0.2, cx, DECK_TOP + 0.012, z - 1.1));
      yellow.push(box(len, 0.02, 0.2, cx, DECK_TOP + 0.012, z + 1.1));
    }
    const laneZ0 = railZ[0] + 4;
    const laneZ1 = railZ[1] - 4;
    const lanes = 6;
    for (let k = 0; k <= lanes; k++) {
      const z = laneZ0 + ((laneZ1 - laneZ0) * k) / lanes;
      const solid = k === 0 || k === lanes;
      if (solid) white.push(box(len, 0.02, 0.18, cx, DECK_TOP + 0.012, z));
      else for (let x = x0 + 2; x < x1 - 3; x += 9) white.push(box(4.5, 0.02, 0.15, x + 2.25, DECK_TOP + 0.012, z));
    }
    // Lajur jalan di belakang rel darat (dua arah) + garis tengah kuning.
    const roadZ = railZ[1] + 9;
    for (let x = x0 + 2; x < x1 - 3; x += 12) yellow.push(box(6, 0.02, 0.2, x + 3, DECK_TOP + 0.012, roadZ));
    white.push(box(len, 0.02, 0.18, cx, DECK_TOP + 0.012, roadZ - 7));
    white.push(box(len, 0.02, 0.18, cx, DECK_TOP + 0.012, roadZ + 7));
    // Tanda meter tiap 10 m di bibir dermaga; tiap 50 m lebih panjang.
    for (let m = Math.ceil(q.minM / 10) * 10; m <= q.maxM; m += 10) {
      const long = m % 50 === 0;
      white.push(box(0.18, 0.02, long ? 2.4 : 1.2, q.x(m), DECK_TOP + 0.36, q.edgeZ + 0.9 + (long ? 1.2 : 0.6)));
    }
    // Batas antar dermaga: garis kuning melintang selebar apron sisi laut.
    for (const b of berths) {
      for (const m of [b.from, b.to]) yellow.push(box(0.35, 0.02, RAIL_SEA_OFFSET + RAIL_GAUGE, q.x(m), DECK_TOP + 0.014, q.edgeZ + (RAIL_SEA_OFFSET + RAIL_GAUGE) / 2));
    }

    // --- menara lampu tiap 80 m di sisi darat ---
    const masts: THREE.BufferGeometry[] = [];
    for (let x = x0 + 40; x < x1; x += 80) {
      const z = q.landZ - 3;
      masts.push(cyl(0.9, 0.6, x, DECK_TOP + 0.3, z, 12));
      const pole = new THREE.CylinderGeometry(0.25, 0.55, 32, 10);
      pole.translate(x, DECK_TOP + 16, z);
      masts.push(pole);
      masts.push(box(5, 0.3, 1.6, x, DECK_TOP + 32.2, z));
      for (let k = -2; k <= 2; k++) masts.push(box(0.8, 0.6, 0.5, x + k * 1.0, DECK_TOP + 31.7, z - 0.6));
    }

    return {
      deck,
      wall,
      cope: merge([cope]),
      fenders: merge(fenders),
      bollards: merge(bollards),
      rails: merge(rails),
      trench: merge(trench),
      white: merge(white),
      yellow: merge(yellow),
      masts: merge(masts),
    };
  }, [len, cx, width, zc, x0, x1, q, berths]);

  const mats = useMemo(() => {
    const concrete = concreteTexture();
    const wallTex = quayWallTexture();
    return {
      deck: new THREE.MeshStandardMaterial({ map: concrete, roughness: 0.92 }),
      wall: new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.95 }),
      cope: new THREE.MeshStandardMaterial({ color: '#d9c23a', roughness: 0.7 }),
      fender: new THREE.MeshStandardMaterial({ color: '#1b1b1d', roughness: 0.85 }),
      bollard: new THREE.MeshStandardMaterial({ color: '#2b2f33', roughness: 0.5, metalness: 0.4 }),
      rail: new THREE.MeshStandardMaterial({ color: '#8b8f94', roughness: 0.35, metalness: 0.85 }),
      trench: new THREE.MeshStandardMaterial({ color: '#5e5d58', roughness: 0.95 }),
      white: new THREE.MeshStandardMaterial({ color: '#eceae2', roughness: 0.8 }),
      yellow: new THREE.MeshStandardMaterial({ color: '#e2b52b', roughness: 0.8 }),
      mast: new THREE.MeshStandardMaterial({ color: '#a7adb3', roughness: 0.5, metalness: 0.6 }),
    };
  }, []);

  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  return (
    <group>
      <mesh geometry={geo.deck} material={mats.deck} receiveShadow />
      <mesh geometry={geo.wall} material={mats.wall} renderOrder={SUNKEN} />
      <mesh geometry={geo.fenders} material={mats.fender} renderOrder={SUNKEN} />
      <mesh geometry={geo.cope} material={mats.cope} />
      <mesh geometry={geo.bollards} material={mats.bollard} castShadow />
      <mesh geometry={geo.trench} material={mats.trench} />
      <mesh geometry={geo.rails} material={mats.rail} />
      <mesh geometry={geo.white} material={mats.white} />
      <mesh geometry={geo.yellow} material={mats.yellow} />
      <mesh geometry={geo.masts} material={mats.mast} castShadow />
      {berths.map((b) => (
        <BerthSign key={b.no} label={b.no} x={q.x((b.from + b.to) / 2)} z={q.edgeZ + RAIL_SEA_OFFSET + RAIL_GAUGE + 2.2} />
      ))}
    </group>
  );
}

/** Nomor dermaga dicat besar di lantai, terbaca dari arah lapangan. */
function BerthSign({ label, x, z }: { label: string; x: number; z: number }) {
  const mat = useMemo(() => {
    const t = nameTexture(label, '#9a9a94');
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.85, transparent: false });
  }, [label]);
  useEffect(() => () => mat.dispose(), [mat]);
  return (
    <mesh material={mat} rotation-x={-Math.PI / 2} position={[x, DECK_TOP + 0.015, z]}>
      <planeGeometry args={[24, 3]} />
    </mesh>
  );
}
