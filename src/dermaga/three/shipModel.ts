'use client';

import { useEffect, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { GLTF } from 'three-stdlib';
import { foldX } from '../lib/shipFit';

/**
 * Aset kapal kontainer (public/models/container_ship.glb, dari Sketchfab).
 *
 * DIUKUR dari berkasnya (scratch: ship-measure): setelah transform node,
 * panjang 91,3 m di sumbu X (x -33,3..58), lebar 12,9 m (z ±6,4), lunas di
 * y = 0, lambung setinggi ±9 m, anjungan sampai 16,9 m. Tiga material:
 * Bridge, Hull, Containers. Node "Containers" (muatan bawaan) TIDAK dipakai:
 * kontainer kapal akan digambar dari data.
 *
 * Berkasnya 21 MB (188 rb segitiga + 10 tekstur PNG), jadi hanya dimuat saat
 * dermaga aktif — tidak ada preload di tingkat modul.
 */
export const SHIP_MODEL_URL = '/models/container_ship.glb';
// Ukuran & pas-skala aset: fungsi murni di lib/shipFit.ts (diuji).
export { SHIP_ASSET, shipFit, type ShipFit } from '../lib/shipFit';

/**
 * Kotak tulisan di tekstur lambung (Hull, 1024²), DIUKUR dari pikselnya
 * (scratch: tex-bbox). "MRC" besar di dua strip hitam (satu per sisi), huruf
 * terbalik atas-bawah; "MRC LINDA" kecil (haluan/buritan) tercermin kiri-kanan.
 */
const HULL_TEXT = {
  big: [
    { box: [469, 914, 596, 943], cx: 532, cy: 929 },
    { box: [430, 975, 562, 1007], cx: 496, cy: 991 },
  ],
  small: [
    { box: [12, 15, 48, 26], cx: 30, cy: 20.5, rot: -0.17, bg: '#000000' },
    { box: [446, 21, 482, 33], cx: 464, cy: 27, rot: 0.17, bg: '#090303' },
    { box: [611, 591, 635, 593], cx: 623, cy: 592, rot: 0, bg: '#0d0603' },
  ],
} as const;

const hullCache = new Map<string, THREE.Material>();

/**
 * Material lambung dengan nama kapal menggantikan tulisan "MRC" aset. Satu
 * tekstur kanvas 1024² per nama (disalin dari tekstur asli lalu ditimpa).
 */
export function hullMaterialFor(base: THREE.Material, name: string): THREE.Material {
  const key = `${base.uuid}:${name}`;
  const hit = hullCache.get(key);
  if (hit) return hit;
  const std = base as THREE.MeshStandardMaterial;
  const src = std.map;
  const img = src?.image as CanvasImageSource | undefined;
  if (!src || !img) return base;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, 1024, 1024);
  const label = name.toUpperCase();
  for (const t of HULL_TEXT.big) {
    const [x0, y0, x1, y1] = t.box;
    g.fillStyle = '#000000';
    g.fillRect(x0 - 4, y0 - 4, x1 - x0 + 8, y1 - y0 + 8);
    g.save();
    g.translate(t.cx, t.cy);
    g.scale(1, -1); // huruf aset terbalik atas-bawah
    g.fillStyle = '#c9c9c9';
    g.font = 'bold 30px Arial, Helvetica, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '4px';
    g.fillText(label, 0, 1, 380);
    g.restore();
  }
  for (const t of HULL_TEXT.small) {
    const [x0, y0, x1, y1] = t.box;
    g.fillStyle = t.bg;
    g.fillRect(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6);
    g.save();
    g.translate(t.cx, t.cy);
    g.rotate(t.rot);
    g.scale(-1, 1); // tercermin kiri-kanan
    g.fillStyle = '#d0d0d0';
    g.font = 'bold 7px Arial, Helvetica, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, 0, 0, 40);
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = src.flipY;
  tex.colorSpace = src.colorSpace;
  tex.wrapS = src.wrapS;
  tex.wrapT = src.wrapT;
  tex.channel = src.channel;
  tex.anisotropy = 4;
  const mat = base.clone() as THREE.MeshStandardMaterial;
  mat.map = tex;
  hullCache.set(key, mat);
  return mat;
}
/** true bila haluan aset di +X setelah transform (ditetapkan dari potret). */
const BOW_PLUS_X = true;

export type ShipPiece = { geometry: THREE.BufferGeometry; material: THREE.Material; name: string };

const cache = new WeakMap<object, ShipPiece[]>();

/**
 * Potongan aset dengan transform dipanggang dan dinormalkan: pusat panjang &
 * lebar di 0, lunas di y = 0, haluan ke +X. Geometri dan material dipakai
 * bersama semua kapal; ukuran tiap kapal lewat skala grupnya.
 */
function buildPieces(gltf: GLTF): ShipPiece[] {
  const hit = cache.get(gltf);
  if (hit) return hit;
  gltf.scene.updateMatrixWorld(true);
  const raw: { geometry: THREE.BufferGeometry; material: THREE.Material; name: string }[] = [];
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // Lewati muatan bawaan: node "Containers" dan anak-anaknya.
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (p.name === 'Containers') return;
    const g = mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld);
    raw.push({ geometry: g, material: mesh.material as THREE.Material, name: mesh.name });
  });
  const box = new THREE.Box3();
  for (const r of raw) {
    r.geometry.computeBoundingBox();
    box.union(r.geometry.boundingBox!);
  }
  const center = new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  const turn = BOW_PLUS_X ? new THREE.Matrix4() : new THREE.Matrix4().makeRotationY(Math.PI);
  const m = turn.multiply(center);
  const mats = new Map<THREE.Material, THREE.Material>();
  const pieces = raw.map((r) => {
    r.geometry.applyMatrix4(m);
    r.geometry.computeBoundingSphere();
    // Salinan material: aset yang sama bisa dipakai di tempat lain.
    let mat = mats.get(r.material);
    if (!mat) {
      mat = r.material.clone();
      // Lambung di bawah tanah digambar dalam urutan SUNKEN (opak); material
      // transparan akan digambar setelah "tutup" kedalaman dan hilang.
      mat.transparent = false;
      // Material "Bridge" (gedung akomodasi) ber-alphaMode BLEND: GLTFLoader
      // ikut mematikan depthWrite. Dipaksa opak tanpa menyalakannya lagi,
      // gedung itu digambar tanpa kedalaman lalu TERTIMPA tanah lapangan yang
      // digambar sesudahnya — gedungnya hilang dari hampir semua sudut.
      mat.depthWrite = true;
      mats.set(r.material, mat);
    }
    return { geometry: r.geometry, material: mat, name: r.name };
  });
  cache.set(gltf, pieces);
  return pieces;
}

/** Tekstur dari material standar (map, normalMap, …). */
function texturesOf(mats: Iterable<THREE.Material>) {
  const out = new Set<THREE.Texture>();
  for (const m of mats) {
    for (const v of Object.values(m as unknown as Record<string, unknown>)) if (v instanceof THREE.Texture) out.add(v);
  }
  return [...out];
}

const foldCache = new Map<string, ShipPiece[]>();

/**
 * Potongan aset dengan sel ruang muat `folded` dilipat (lihat lib/shipFit).
 * Hanya X tiap vertex yang dipindah; atribut lain dipakai bersama. Di-cache
 * per pola lipatan — kapal dengan pola sama berbagi geometri.
 */
export function foldedPieces(pieces: ShipPiece[], folded: readonly number[]): ShipPiece[] {
  if (!folded.length) return pieces;
  const key = folded.join(',');
  const hit = foldCache.get(key);
  if (hit) return hit;
  const out = pieces.map((p) => {
    const g = p.geometry.clone();
    const pos = g.attributes.position as THREE.BufferAttribute;
    const arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      arr[i * 3] = foldX(pos.getX(i), folded);
      arr[i * 3 + 1] = pos.getY(i);
      arr[i * 3 + 2] = pos.getZ(i);
    }
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    g.computeBoundingSphere();
    return { ...p, geometry: g };
  });
  foldCache.set(key, out);
  return out;
}

let warmed: Promise<void> | null = null;

/**
 * Aset kapal siap gambar. Tekstur diunggah ke GPU SATU per frame dan shader
 * dikompilasi asinkron SEBELUM kapal ditampilkan: unggah 10 tekstur sekaligus
 * di frame pertama tampil adalah jenis macet GPU 1–4 dtk yang dulu terlihat
 * sebagai lag saat zoom.
 */
export function useShipModel(): ShipPiece[] | null {
  const gltf = useGLTF(SHIP_MODEL_URL, false, false) as unknown as GLTF;
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const [ready, setReady] = useState(false);
  const pieces = buildPieces(gltf);

  useEffect(() => {
    let alive = true;
    warmed ??= (async () => {
      const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
      for (const t of texturesOf(new Set(pieces.map((p) => p.material)))) {
        gl.initTexture(t);
        await frame();
      }
      const probe = new THREE.Group();
      for (const p of pieces) probe.add(new THREE.Mesh(p.geometry, p.material));
      try {
        await gl.compileAsync(probe, camera, scene);
      } catch {
        // Kompilasi akan terjadi saat digambar pertama kali; tidak fatal.
      }
    })();
    void warmed.then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [gl, camera, scene, pieces]);

  return ready ? pieces : null;
}
