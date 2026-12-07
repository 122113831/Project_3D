import * as THREE from 'three';
import { PITCH } from '@/lib/constants';
import type { YardBlock } from '@/lib/types';
import { inputActive } from '@/lib/modelWarmup';
import { LOD_MAX_CONTAINERS, LOD_SLACK, selectNear, type RankedChunk } from '@/lib/lodBudget';

/**
 * Registry level-of-detail per POTONGAN blok (lihat src/lib/lodBudget.ts).
 *
 * Aset GLB kontainer 8.379 segitiga dan tank 78.630. Dipakai untuk seluruh
 * lapangan sekaligus itu ratusan juta segitiga per frame — tidak ada GPU yang
 * sanggup. Jadi kontainer jauh tetap memakai geometri prosedural (~200-320
 * segitiga) dan hanya potongan blok terdekat yang naik ke model penuh, sampai
 * jumlah kontainernya mencapai LOD_MAX_CONTAINERS — berapa pun isi yard-nya.
 *
 * Pergantiannya cuma mengubah `visible` group potongan dekat dan bendera
 * sembunyi instance di layer jauh (lihat setFar). Tidak ada geometri yang
 * dibuat ulang dan matriks tidak di-upload ulang saat kamera bergerak.
 */
export type LodEntry = {
  /** Kunci potongan (blok#potongan). Anggaran dihitung per kunci. */
  key: string;
  /** Jumlah kontainer entri ini di potongannya. */
  count: number;
  /** Group model detail potongan ini (untuk satu kelompok livery). */
  near: THREE.Object3D;
  /** Tampilkan / sembunyikan kontainer potongan ini di layer jauh. */
  setFar: (visible: boolean) => void;
  /**
   * Model detail potongan ini sudah dipasang dan shadernya siap. Potongan
   * dipasang saat PERTAMA kali terpilih (request), bukan saat data dimuat —
   * memasang semuanya di awal terukur menambah macet muat yard penuh ±1 dtk.
   */
  ready: boolean;
  request: () => void;
  bounds: THREE.Box3;
};

const registry = new Set<LodEntry>();

/** Jarak kamera ke kotak potongan (meter) di mana model penuh mulai dipertimbangkan. */
export const LOD_DISTANCE = 240;

/** Paling banyak sekian kelompok naik ke level dekat dalam satu frame. */
export const PROMOTE_PER_FRAME = 16;

export function blockBounds(block: YardBlock): THREE.Box3 {
  return new THREE.Box3(
    new THREE.Vector3(block.originX, 0, block.originZ),
    new THREE.Vector3(
      block.originX + block.slots * PITCH.teu,
      block.tiers * PITCH.tier,
      block.originZ + block.rows * PITCH.row,
    ),
  );
}

export function registerLod(entry: LodEntry) {
  registry.add(entry);
  return () => {
    registry.delete(entry);
  };
}

type Agg = { d: number; count: number; near: boolean; inView: boolean };
const agg = new Map<string, Agg>();
const ranked: RankedChunk[] = [];
const frustum = new THREE.Frustum();
const viewProj = new THREE.Matrix4();
const forward = new THREE.Vector3();
const focus = new THREE.Vector3();

/** Titik fokus paling jauh sekian meter dari kamera (kamera hampir mendatar). */
const FOCUS_MAX = 120;

/**
 * Titik yang sedang dilihat: tempat arah pandang kamera menyentuh tanah
 * (biasanya juga titik putar orbit), dibatasi FOCUS_MAX. Detail mengikuti
 * titik ini, bukan kotak terdekat ke lensa — di yard penuh 300 kontainer
 * hanya ±10 slot satu blok, dan kotak terdekat ke lensa ada di pojok layar.
 */
function focusPoint(camera: THREE.Camera, out: THREE.Vector3) {
  camera.getWorldDirection(forward);
  const t = forward.y < -1e-3 ? Math.min(FOCUS_MAX, -camera.position.y / forward.y) : FOCUS_MAX;
  return out.copy(camera.position).addScaledVector(forward, t);
}

/** Posisi kamera terakhir yang dilihat updateLod (untuk prioritas pembangunan model). */
const lastCamera = new THREE.Vector3(Number.NaN, 0, 0);

const priorities = new WeakMap<YardBlock, () => number>();
/**
 * Fungsi prioritas STABIL per blok untuk modelWarmup.ensureModel: jarak blok
 * ke kamera saat dievaluasi (makin dekat makin dulu). Sebelum kamera pertama
 * kali terlihat, semua blok setara.
 */
export function blockPriority(block: YardBlock): () => number {
  let f = priorities.get(block);
  if (!f) {
    const bounds = blockBounds(block);
    f = () => (Number.isNaN(lastCamera.x) ? 0 : bounds.distanceToPoint(lastCamera));
    priorities.set(block, f);
  }
  return f;
}

/**
 * Potongan yang boleh detail untuk sebuah pandangan kamera. Potongan yang
 * TERLIHAT didahulukan: urutan jarak saja menghabiskan anggaran untuk blok di
 * bawah / di belakang kamera (kamera rendah di atas blok tetangga) — terukur
 * 270 kontainer detail di luar layar sementara kontainer di depan kamera tetap
 * kotak sederhana. Di antara yang terlihat, yang terdekat ke titik fokus.
 */
function chooseFor(camera: THREE.Camera): Set<string> {
  viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(viewProj);
  focusPoint(camera, focus);
  agg.clear();
  for (const entry of registry) {
    // Jarak ke kamera menentukan BOLEH tidaknya detail (LOD_DISTANCE).
    const dCam = entry.bounds.distanceToPoint(camera.position);
    if (dCam >= LOD_DISTANCE) continue;
    const d = entry.bounds.distanceToPoint(focus);
    const a = agg.get(entry.key);
    if (!a) agg.set(entry.key, { d, count: entry.count, near: entry.near.visible, inView: frustum.intersectsBox(entry.bounds) });
    else {
      if (d < a.d) a.d = d;
      a.count += entry.count;
      a.near ||= entry.near.visible;
    }
  }

  ranked.length = 0;
  for (const [key, a] of agg) ranked.push({ key, count: a.count, near: a.near });
  ranked.sort((x, y) => {
    const ax = agg.get(x.key)!;
    const ay = agg.get(y.key)!;
    return ax.inView === ay.inView ? ax.d - ay.d : ax.inView ? -1 : 1;
  });
  return selectNear(ranked, LOD_MAX_CONTAINERS, LOD_SLACK);
}

/**
 * Cara memilih yang detail:
 * - 'budget' (terminal): potongan terlihat & terdekat ke titik fokus sampai
 *   ±300 kontainer (chooseFor).
 * - 'blocks' (depo): cara lama — 4 BLOK terdekat ke kamera, semua model
 *   detailnya disiapkan sejak dimuat. Depo kecil; atas permintaan pengguna
 *   (2026-12-07) depo kembali ke cara ini karena detailnya terasa telat.
 */
export type LodMode = 'budget' | 'blocks';
let mode: LodMode = 'budget';
export function setLodMode(m: LodMode) {
  mode = m;
}

/** Mode 'blocks': sekian blok terdekat naik ke detail. */
export const LOD_MAX_BLOCKS = 4;
/** Blok yang sudah detail baru turun kalau peringkatnya lewat LOD_MAX_BLOCKS + ini. */
const BLOCK_HYSTERESIS = 1;
const blockDist = new Map<string, number>();
const blockNear = new Map<string, boolean>();
const chosenBlocks = new Set<string>();

function chooseBlocks(camera: THREE.Camera): Set<string> {
  blockDist.clear();
  blockNear.clear();
  for (const entry of registry) {
    const d = entry.bounds.distanceToPoint(camera.position);
    const cur = blockDist.get(entry.key);
    if (cur === undefined || d < cur) blockDist.set(entry.key, d);
    blockNear.set(entry.key, (blockNear.get(entry.key) ?? false) || entry.near.visible);
  }
  const keys = [...blockDist.keys()].filter((k) => blockDist.get(k)! < LOD_DISTANCE);
  keys.sort((a, b) => blockDist.get(a)! - blockDist.get(b)!);
  chosenBlocks.clear();
  keys.forEach((k, rank) => {
    if (rank < (blockNear.get(k) ? LOD_MAX_BLOCKS + BLOCK_HYSTERESIS : LOD_MAX_BLOCKS)) chosenBlocks.add(k);
  });
  return chosenBlocks;
}

/**
 * @returns true kalau ada potongan yang berganti level — pemanggil perlu
 * meminta frame baru karena frameloop="demand".
 */
export function updateLod(camera: THREE.Camera): boolean {
  lastCamera.copy(camera.position);
  const chosen = mode === 'blocks' ? chooseBlocks(camera) : chooseFor(camera);

  let changed = false;
  let promoted = 0;
  // Kamera sedang digerakkan: potongan baru tidak dinaikkan ke detail dulu
  // (tetap kotak sederhana); begitu input berhenti, yang tertunda langsung
  // naik. `changed = true` membuat frame berikutnya diminta, jadi penundaan
  // ini pasti dituntaskan walau frameloop "demand".
  const hold = inputActive();
  for (const entry of registry) {
    const near = chosen.has(entry.key);
    if (near && !entry.ready) {
      // Belum dipasang: minta dipasang; potongan tetap kotak sederhana
      // sampai siap (yang memasang memanggil invalidate saat selesai).
      // Diminta langsung, tidak dicicil dan tidak disiapkan lebih awal
      // saat kamera terbang: keduanya terukur (2026-12-07) menambah
      // hentakan saat terbang atau membuat detail lebih telat.
      entry.request();
      continue;
    }
    if (entry.near.visible === near) continue;
    if (near && hold) {
      changed = true;
      continue;
    }
    if (near) {
      // Kenaikan ke level dekat DICICIL. Tiap kelompok yang pertama kali
      // tampak berarti buffer instance + VAO baru di GPU; ratusan mesh
      // sekaligus dalam satu frame terukur menghentak 0,2–0,3 dtk. Sisanya
      // naik di frame berikut (changed = true meminta frame lagi).
      // Penurunan tidak dibatasi: itu hanya menyembunyikan.
      if (promoted >= PROMOTE_PER_FRAME) {
        changed = true;
        continue;
      }
      promoted += 1;
    }
    entry.near.visible = near;
    entry.setFar(!near);
    changed = true;
  }
  return changed;
}
