'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { YardContainer } from '@/lib/types';
import type { WorldCell } from '../lib/shipFit';
import { DeckContainers, type DeckBox } from './DeckContainers';
import { SUNKEN } from './order';

/** Penyempitan dinding palka di lantai, tiap sisi (m) — lambung melengkung di bawah. */
export const BOTTOM_TAPER = 2.4;

/** Durasi animasi tutup palka diangkat ke dermaga (detik). */
const LIFT_S = 2.5;

/**
 * Satu palka yang terbuka (koordinat lokal kapal, y relatif muka air):
 *
 * - dinding & lantai palka: aset kapal tidak punya ruang palka di dalam
 *   lambung, jadi dibuat kotak yang hanya digambar sisi DALAMnya;
 * - pemandu sel (cell guide) kuning di batas row;
 * - kontainer palka (model realistis seperti di lapangan) dari ITEM;
 * - tutup palka yang diangkat lalu diletakkan di dermaga di luar jalur crane
 *   (arahnya tetap seperti di kapal); saat palka DITUTUP animasinya berjalan
 *   mundur (dermaga → palka) dan baru setelah itu isi palka disembunyikan
 *   (onClosed).
 *
 * Semua yang berada di bawah tanah lapangan digambar dalam urutan SUNKEN
 * (lihat order.ts). Tutup palka di lambung dan air di dalam palka dibuang
 * lewat lubang shader (holes.ts) oleh Vessel.
 */
export function OpenHatch({
  cell,
  floor,
  hatchHalf,
  boxes,
  coverTarget,
  coverColor = '#9e1f22',
  onPick,
  closing = false,
  onClosed,
}: {
  cell: WorldCell;
  /** Y lantai palka (lokal, relatif muka air). */
  floor: number;
  /** Setengah lebar mulut palka. */
  hatchHalf: number;
  boxes: DeckBox[];
  /** Tempat tutup palka diletakkan (lokal kapal). */
  coverTarget: [number, number, number];
  coverColor?: string;
  onPick: (c: YardContainer) => void;
  /** true = palka sedang ditutup: tutup kembali dari dermaga ke palka. */
  closing?: boolean;
  /** Dipanggil sekali setelah tutup kembali duduk di palka. */
  onClosed?: () => void;
}) {
  const len = cell.b - cell.a - 0.9;
  const mid = (cell.a + cell.b) / 2;
  const top = cell.deck + 0.6;
  const bottom = floor - 0.3;

  const geo = useMemo(() => {
    // Dinding meruncing ke bawah (mengikuti lengkung lambung): lebar penuh
    // mulut palka di atas, BOTTOM_TAPER lebih sempit tiap sisi di lantai.
    const liner = new THREE.BoxGeometry(len, top - bottom, hatchHalf * 2);
    const lp = liner.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < lp.count; i++) {
      if (lp.getY(i) < 0) lp.setZ(i, Math.sign(lp.getZ(i)) * (hatchHalf - BOTTOM_TAPER));
    }
    liner.computeVertexNormals();
    liner.translate(mid, (top + bottom) / 2, 0);
    const guides: THREE.BufferGeometry[] = [];
    // Pemandu sel hanya selebar lantai palka (dinding meruncing ke bawah),
    // supaya tidak menembus sisi lambung yang melengkung.
    const inner = hatchHalf - BOTTOM_TAPER - 0.1;
    for (let z = -inner; z <= inner + 1e-6; z += 2.5) {
      for (const x of [cell.a + 0.5, cell.b - 0.5]) {
        const g = new THREE.BoxGeometry(0.18, top - bottom - 0.4, 0.18);
        g.translate(x, (top + bottom) / 2, z);
        guides.push(g);
      }
    }
    const guide = mergeGeometries(guides, false)!;
    guides.forEach((g) => g.dispose());
    const cover = new THREE.BoxGeometry(len - 0.3, 1.0, hatchHalf * 2);
    return { liner, guide, cover };
  }, [len, mid, top, bottom, hatchHalf, cell.a, cell.b]);
  const mats = useMemo(
    () => ({
      liner: new THREE.MeshStandardMaterial({ color: '#3b4249', roughness: 0.9, side: THREE.BackSide }),
      guide: new THREE.MeshStandardMaterial({ color: '#d6a51c', roughness: 0.6 }),
      cover: new THREE.MeshStandardMaterial({ color: coverColor, roughness: 0.6 }),
    }),
    [coverColor],
  );
  useEffect(() => () => Object.values(geo).forEach((g) => g.dispose()), [geo]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  // Tutup palka: p = 0 duduk di palka, p = 1 tergeletak di dermaga. Buka =
  // p naik ke 1, tutup = p turun ke 0 (animasi yang sama, mundur). Di
  // perjalanan tutup naik melengkung; arahnya tidak berubah.
  const coverRef = useRef<THREE.Mesh>(null);
  const p = useRef(0);
  const closedSent = useRef(false);
  const from = useMemo(() => new THREE.Vector3(mid, cell.deck + 0.5, 0), [mid, cell.deck]);
  const to = useMemo(() => new THREE.Vector3(...coverTarget), [coverTarget]);
  useEffect(() => {
    if (!closing) closedSent.current = false;
  }, [closing]);
  useFrame((state, dt) => {
    const m = coverRef.current;
    if (!m) return;
    const step = Math.min(dt, 0.1) / LIFT_S;
    p.current = Math.min(1, Math.max(0, p.current + (closing ? -step : step)));
    const e = p.current * p.current * (3 - 2 * p.current);
    const lift = 9;
    m.position.set(
      from.x + (to.x - from.x) * e,
      // Parabola: naik setinggi `lift` di tengah perjalanan.
      from.y + (to.y - from.y) * e + lift * 4 * e * (1 - e),
      from.z + (to.z - from.z) * e,
    );
    const moving = closing ? p.current > 0 : p.current < 1;
    if (moving) state.invalidate();
    else if (closing && !closedSent.current) {
      closedSent.current = true;
      onClosed?.();
    }
  });

  return (
    <group>
      <mesh geometry={geo.liner} material={mats.liner} renderOrder={SUNKEN} />
      <mesh geometry={geo.guide} material={mats.guide} renderOrder={SUNKEN} />
      <DeckContainers boxes={boxes} onPick={onPick} renderOrder={SUNKEN} />
      <mesh ref={coverRef} geometry={geo.cover} material={mats.cover} position={from.toArray()} castShadow />
    </group>
  );
}
