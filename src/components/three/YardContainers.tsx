'use client';

import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGLTF } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BOX } from '@/lib/constants';
import {
  TARGET_LINEAR,
  containerModelFor,
  containerModelPlainFor,
  reeferModelPlainFor,
  tankModelPlainFor,
  CONTAINER_MODEL_URL,
  REEFER_MODEL_URL,
  reeferModelFor,
  TANK_MODEL_URL,
  tankModelFor,
  type InstancedModel,
  type ModelPart,
} from '@/lib/containerModel';
import {
  createContainerGeometry,
  createReeferGeometry,
  createTankGeometry,
} from '@/lib/geometry';
import { writeColors, writeMatrices } from '@/lib/instances';
import { isoFor } from '@/lib/containerCode';
import { useCodedGeometry } from './useCodedGeometry';

import { isOpenTop, realisticContainerModel } from '@/lib/realisticContainer';
import { realisticReeferModel } from '@/lib/realisticReefer';
import { realisticTankModel } from '@/lib/realisticTank';
import { marksListeners } from '@/lib/realisticContainer';
import { liveryKey, type Livery } from '@/lib/livery';
import { ensureModel, idleTask, onModelBuilt, trackCompile, whenQuiet } from '@/lib/modelWarmup';
import { useLivery } from '@/store/useLivery';
import type { YardBlock, YardContainer } from '@/lib/types';
import { useYard } from '@/store/useYard';
import { useEditor } from '@/store/useEditor';
import { useYardView } from '@/store/useYardView';
import { blockBounds, blockPriority, registerLod, setLodMode, updateLod, type LodEntry } from './lodRegistry';
import { LOD_EAGER_MAX, chunkSlotsFor, lodChunkOf } from '@/lib/lodBudget';
import { containerPosition } from '@/lib/yard';
import { registerPickable } from './pickRegistry';

/**
 * Level jauh: geometri prosedural, ~200-320 segitiga per kontainer.
 *
 * Geometri dan material dipakai bersama oleh SEMUA blok, jadi GPU tidak
 * pernah berganti vertex buffer maupun program shader di antara blok —
 * pergantian state inilah yang mahal, bukan jumlah objeknya.
 */
function useFarAssets() {
  return useMemo(() => {
    const material = new THREE.MeshPhongMaterial({
      shininess: 14,
      specular: new THREE.Color('#20242a'),
    });
    // Disamakan dengan tingkat terang map LOD dekat.
    //
    // Map aset dinormalkan ke TARGET_LINEAR saat dimuat, sedangkan material ini
    // dulu dibiarkan putih. Akibatnya instanceColor yang sama menghasilkan
    // kontainer 18% lebih terang di kejauhan daripada di dekat, dan pergantian
    // LOD-nya terlihat berkedip. Dengan disamakan, satu warna berarti satu
    // kecerahan di kedua level detail.
    material.color.setRGB(TARGET_LINEAR, TARGET_LINEAR, TARGET_LINEAR, THREE.LinearSRGBColorSpace);
    // Kontainer yang sedang tampil sebagai model detail disembunyikan di
    // layer jauh lewat warna instance negatif (lihat applyFarHidden): semua
    // titiknya dilempar ke luar layar, jadi tidak tergambar. Matriksnya tetap,
    // jadi picking (raycast CPU) tetap mengenai kontainer itu.
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        #ifdef USE_INSTANCING_COLOR
          if (instanceColor.r < -0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        #endif`,
      );
    };
    const part = (name: string, geometry: THREE.BufferGeometry): ModelPart[] => [
      { name, geometry, material },
    ];
    return {
      gp20: part('box20', createContainerGeometry(BOX.len20)),
      gp40: part('box40', createContainerGeometry(BOX.len40)),
      reefer20: part('reefer20', createReeferGeometry(BOX.len20)),
      reefer40: part('reefer40', createReeferGeometry(BOX.len40)),
      tank20: part('tank20', createTankGeometry()),
    };
  }, []);
}

/**
 * Kelompok render sebuah kontainer.
 *
 * Reefer itu STATUS, bukan jenis — sebuah reefer tetap 20ft atau 40ft dan
 * tetap ikut mode pewarnaan seperti yang lain. Yang berbeda cuma asetnya.
 * Tank diperiksa lebih dulu karena jenisnya lebih menentukan bentuk.
 */
const kindOf = (c: YardContainer) =>
  c.type === 'tank' ? 'tank' : c.status === 'reefer' ? 'reefer' : 'gp';

type DetailSet = {
  container: InstancedModel;
  reefer: InstancedModel;
  tank: InstancedModel;
};

type DetailModels = {
  /** Dinormalkan abu-abu, siap diwarnai menurut line/status/ukuran. */
  tinted: DetailSet;
  /**
   * Cat aslinya apa adanya, dipakai saat pewarnaan dimatikan.
   *
   * null selama belum pernah dibutuhkan. Membangunnya menyalin geometri dan
   * memaksa tekstur asli aset ikut diunggah ke GPU — terukur 31 MB tambahan
   * untuk ketiga aset kontainer. Pengguna yang tidak pernah mematikan
   * pewarnaan tidak perlu membayarnya.
   */
  plain: DetailSet | null;
};

/** Level dekat: aset GLB, dipotong-potong sekali lalu di-instance. */
function useDetailModels(plainNeeded: boolean): DetailModels {
  // Draco/meshopt dimatikan: ketiga file tidak memakainya, dan mengaktifkannya
  // membuat drei menarik decoder dari CDN yang tidak pernah terpakai.
  const [container, reefer, tank] = useGLTF(
    [CONTAINER_MODEL_URL, REEFER_MODEL_URL, TANK_MODEL_URL],
    false,
    false,
  );
  const tinted = useMemo(
    () => ({
      container: containerModelFor(container),
      reefer: reeferModelFor(reefer),
      tank: tankModelFor(tank),
    }),
    [container, reefer, tank],
  );

  // Dibangun saat pertama kali dibutuhkan saja. Hasilnya di-cache di
  // containerModel, jadi menyalakan dan mematikan pewarnaan berulang kali tidak
  // membangunnya lagi.
  const plain = useMemo(
    () =>
      plainNeeded
        ? {
            container: containerModelPlainFor(container),
            reefer: reeferModelPlainFor(reefer),
            tank: tankModelPlainFor(tank),
          }
        : null,
    [plainNeeded, container, reefer, tank],
  );

  return useMemo(() => ({ tinted, plain }), [tinted, plain]);
}

useGLTF.preload([CONTAINER_MODEL_URL, REEFER_MODEL_URL, TANK_MODEL_URL], false, false);

type LayerProps = {
  block: YardBlock;
  items: YardContainer[];
  part: ModelPart;
  /** Hanya satu layer per group yang diraycast saat klik. */
  pickable?: boolean;
  /** Material lapisan ini sudah membawa cat aslinya sendiri. */
  ownColors?: boolean;
  /** Cat badan livery kelompok ini (level jauh, saat pewarnaan mati). */
  bodyPaint?: string;
  /** Layer jauh: bendera sembunyi per kontainer (potongan yang sedang detail). */
  farCtl?: FarControl;
};

/**
 * Bendera sembunyi kontainer di layer jauh satu kelompok. hidden[i] = 1 untuk
 * kontainer items[i] yang sedang tampil sebagai model detail; semua mesh
 * layer jauh kelompok itu (satu per part) ikut disembunyikan bersamaan.
 */
type FarControl = { hidden: Uint8Array; meshes: Set<THREE.InstancedMesh> };

/** Komponen merah asli tiap instance yang sedang disembunyikan (untuk dipulihkan). */
const farBackup = new WeakMap<THREE.InstancedMesh, Float32Array>();

/**
 * Terapkan bendera sembunyi ke warna instance: merah = -1 disembunyikan oleh
 * shader layer jauh (useFarAssets), nilai aslinya disimpan untuk dipulihkan.
 * Dipanggil juga sesudah writeColors, yang menulis ulang semua warna.
 */
function applyFarHidden(mesh: THREE.InstancedMesh, hidden: Uint8Array) {
  const col = mesh.instanceColor;
  if (!col) return;
  const a = col.array as Float32Array;
  const n = Math.min(hidden.length, mesh.count);
  let backup = farBackup.get(mesh);
  if (!backup || backup.length !== hidden.length) {
    backup = new Float32Array(hidden.length);
    farBackup.set(mesh, backup);
  }
  let dirty = false;
  for (let i = 0; i < n; i++) {
    const r = a[i * 3];
    if (hidden[i]) {
      if (r > -0.5) {
        backup[i] = r;
        a[i * 3] = -1;
        dirty = true;
      }
    } else if (r < -0.5) {
      a[i * 3] = backup[i];
      dirty = true;
    }
  }
  if (dirty) col.needsUpdate = true;
}

function InstancedLayer({ block, items, part, pickable = false, ownColors = false, bodyPaint, farCtl }: LayerProps) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);

  const colorMode = useYard((s) => s.colorMode);
  const filter = useYard((s) => s.filter);
  const selectedNo = useYard((s) => s.selected?.no ?? null);
  const shadows = useYard((s) => s.options.shadows);
  const paintStyle = useYard((s) => (s.options.detail ? s.options.containerStyle : 'asset'));

  // Kontainer realistis: geometri membawa NOMOR ASLI tiap kontainer sebagai
  // atribut instance, digambar shader di badannya. Atribut lain dibagi
  // dengan geometri aslinya, jadi buffer GPU-nya tidak berlipat.
  // (useCodedGeometry: aman terhadap efek ganda StrictMode — lihat di sana.)
  const codes = useMemo(
    () => (part.material.userData.containerCode ? items.map((c) => ({ no: c.no, iso: isoFor(c) })) : null),
    [part, items],
  );
  const geometry = useCodedGeometry(part.geometry, codes);

  // Matriks ditulis sekali. Posisi kontainer tidak pernah berubah, jadi buffer
  // ini di-upload ke GPU satu kali lalu tidak disentuh lagi.
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    writeMatrices(mesh, block, items);
    invalidate();
    // geometry: ganti geometri = args berubah = R3F membuat mesh baru, yang
    // matriksnya masih kosong.
  }, [block, items, part, geometry, invalidate]);

  // Warna ditulis ulang saat mode warna / filter / seleksi berubah.
  // Ini buffer terpisah dari matriks, jadi ganti filter tidak menyentuh posisi.
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    writeColors(mesh, items, colorMode, filter, selectedNo, ownColors, paintStyle, bodyPaint);
    // writeColors menulis ulang semua warna: bendera sembunyi dipasang lagi.
    if (farCtl) applyFarHidden(mesh, farCtl.hidden);
    invalidate();
  }, [items, part, geometry, colorMode, filter, selectedNo, ownColors, paintStyle, bodyPaint, farCtl, invalidate]);

  useEffect(() => {
    const mesh = ref.current;
    if (!mesh || !farCtl) return;
    farCtl.meshes.add(mesh);
    applyFarHidden(mesh, farCtl.hidden);
    return () => {
      farCtl.meshes.delete(mesh);
    };
  }, [farCtl, geometry]);

  useEffect(() => {
    const mesh = ref.current;
    if (!mesh || !pickable) return;
    return registerPickable({ mesh, block, items });
  }, [block, items, pickable, geometry]);

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, part.material, items.length]}
      // JANGAN biarkan R3F membuang geometri/material saat layer dilepas:
      // keduanya milik bersama (model di-cache untuk seluruh lapangan, dan
      // salinan berkode nomor berbagi buffer posisi/normal/UV). Dulu
      // pembuangan otomatis itu menghapus buffer bersama dari GPU setiap kali
      // satu layer dilepas — jendela detail ditutup, pewarnaan diganti, livery
      // dikelompokkan ulang — dan layer lain lalu tergambar HITAM. Salinan
      // berkode dibuang manual oleh disposeCodes di atas.
      dispose={null}
      castShadow={shadows}
      receiveShadow={shadows}
      // frustumCulled dibiarkan aktif: karena mesh dipecah per blok, blok yang
      // di luar layar tidak ikut dikirim ke GPU sama sekali.
    />
  );
}

/** Tekstur yang sudah (atau sedang) diunggah ke GPU lewat pemanasan. */
const warmed = new WeakMap<THREE.Texture, Promise<void>>();

/**
 * Unggah tekstur level dekat ke GPU satu per satu, di slot tenang (tanpa
 * input kamera). Tanpa ini semua atlas livery blok yang naik ke level dekat
 * diunggah dalam SATU frame saat zoom — GPU terintegrasi macet 0,2–0,9 dtk
 * per ledakan walau main thread bebas.
 */
function warmTextures(gl: THREE.WebGLRenderer, parts: ModelPart[]): Promise<unknown> {
  const jobs: Promise<void>[] = [];
  for (const part of parts) {
    const m = part.material as THREE.MeshPhongMaterial;
    const marks = (m.userData.marksUniform as { value: THREE.Texture } | undefined)?.value;
    for (const tex of [marks, m.map, m.normalMap]) {
      if (!tex || !tex.image) continue;
      let job = warmed.get(tex);
      if (!job) {
        job = idleTask(() => gl.initTexture(tex));
        warmed.set(tex, job);
      }
      jobs.push(job);
    }
  }
  return Promise.all(jobs);
}

type StackProps = {
  block: YardBlock;
  items: YardContainer[];
  far: ModelPart[];
  near: ModelPart[] | null;
  /** Material level dekat sudah membawa cat aslinya sendiri. */
  nearOwnColors?: boolean;
  /** Cat badan livery kelompok ini — level jauh memakainya saat pewarnaan mati. */
  bodyPaint?: string;
  /** Lebar potongan LOD blok ini (chunkSlotsFor), sama untuk semua kelompoknya. */
  chunkSlots: number;
  /** Pasang semua model detail sejak awal (yard kecil, lihat LOD_EAGER_MAX). */
  eager: boolean;
};

/**
 * Satu kelompok kontainer sejenis dalam satu blok, dengan dua level detail.
 *
 * Keduanya dibangun sekaligus dan hanya `visible`-nya yang ditukar. Alternatif
 * "ganti geometry saat kamera dekat" memaksa InstancedMesh dibuat ulang dan
 * seluruh matriks ditulis + di-upload lagi — persis saat kamera sedang
 * bergerak, yaitu saat frame budget paling sempit.
 */
/** Satu potongan LOD kelompok ini: kontainernya, indeksnya di `items`, dan kotak batasnya. */
type Chunk = { id: number; items: YardContainer[]; index: number[]; bounds: THREE.Box3 };

const _p = new THREE.Vector3();

/** Pecah kontainer satu kelompok ke potongan LOD selebar `width` slot (sama untuk semua kelompok satu blok). */
function chunksOf(block: YardBlock, items: YardContainer[], width: number): Chunk[] {
  const map = new Map<number, Chunk>();
  items.forEach((c, i) => {
    const id = lodChunkOf(c.bay, width);
    let ch = map.get(id);
    if (!ch) {
      ch = { id, items: [], index: [], bounds: new THREE.Box3() };
      map.set(id, ch);
    }
    ch.items.push(c);
    ch.index.push(i);
    const [x, y, z] = containerPosition(block, c);
    ch.bounds.expandByPoint(_p.set(x, y, z));
  });
  // Pusat kontainer → badannya (setengah 40ft ± sedikit), ikut rotasi blok.
  for (const ch of map.values()) ch.bounds.expandByScalar(BOX.len40 / 2);
  return [...map.values()].sort((x, y) => x.id - y.id);
}

/** Model detail yang sudah dipanaskan sejak awal (satu potongan per model, lihat ContainerStack). */
const prewarmed = new WeakSet<ModelPart[]>();
/** Potongan yang shadernya sedang disiapkan. */
const preparing = new WeakSet<LodEntry>();

const ContainerStack = memo(function ContainerStack({ block, items, far, near, nearOwnColors = false, bodyPaint, chunkSlots, eager }: StackProps) {
  const chunkRefs = useRef(new Map<number, THREE.Group>());
  const invalidate = useThree((s) => s.invalidate);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);

  // Potongan LOD dan bendera sembunyi layer jauh, dibuat ulang hanya saat isi
  // kelompok berubah (items stabil antar render, lihat Blocks).
  const chunks = useMemo(() => chunksOf(block, items, chunkSlots), [block, items, chunkSlots]);
  const farCtl = useMemo<FarControl>(() => ({ hidden: new Uint8Array(items.length), meshes: new Set() }), [items]);

  // Potongan yang model detailnya sudah dipasang (diminta registry LOD saat
  // pertama kali terpilih). Potongan yang tidak pernah didekati kamera tidak
  // pernah membuat mesh detail sama sekali.
  const [live, setLive] = useState<ReadonlySet<number>>(() => new Set());
  const entries = useRef(new Map<number, LodEntry>());

  // Daftarkan semua potongan ke registry LOD (murah: belum ada mesh detail).
  useEffect(() => {
    if (!near) return;
    // Kelompok PERTAMA yang memakai model detail ini memasang satu potongan
    // (yang terkecil) sejak awal, supaya shader & teksturnya dikompilasi saat
    // halaman dimuat — bukan saat kamera pertama kali mendekat. Material
    // dipakai bersama antar potongan dan blok, jadi sesudah itu potongan lain
    // langsung siap. Tanpa ini logo di depo telat muncul beberapa detik tiap
    // kali kamera mendekati livery baru (2026-12-07).
    //
    // Yard kecil (eager, mis. depo): SEMUA potongan dipasang sejak awal
    // seperti sebelum LOD per potongan — memasangnya saat didekati terukur
    // jeda 1,1 dtk dan logo telat 1,8 dtk setelah kamera sampai, padahal
    // memasang semuanya di yard kecil murah.
    const first = !prewarmed.has(near) && chunks.length > 0;
    if (first) prewarmed.add(near);
    const smallest = first ? chunks.reduce((m, ch) => (ch.items.length < m.items.length ? ch : m)) : null;
    setLive(eager ? new Set(chunks.map((ch) => ch.id)) : smallest ? new Set([smallest.id]) : new Set());
    const offs: (() => void)[] = [];
    for (const ch of chunks) {
      const group = chunkRefs.current.get(ch.id);
      if (!group) continue;
      const setFar = (visible: boolean) => {
        for (const i of ch.index) farCtl.hidden[i] = visible ? 0 : 1;
        for (const mesh of farCtl.meshes) applyFarHidden(mesh, farCtl.hidden);
      };
      const entry: LodEntry = {
        key: `${block.id}#${ch.id}`,
        count: ch.items.length,
        near: group,
        setFar,
        bounds: ch.bounds,
        ready: false,
        request: () => setLive((prev) => (prev.has(ch.id) ? prev : new Set(prev).add(ch.id))),
      };
      entries.current.set(ch.id, entry);
      const off = registerLod(entry);
      offs.push(() => {
        off();
        entries.current.delete(ch.id);
        // Lepas dari registry = kembali ke kotak sederhana, supaya tidak ada
        // potongan yang tertinggal detail tanpa diatur lagi.
        if (group.visible) {
          group.visible = false;
          setFar(true);
        }
      });
    }
    invalidate();
    return () => {
      for (const off of offs) off();
    };
  }, [block, near, chunks, farCtl, invalidate, eager]);

  // Potongan yang baru dipasang: shader dikompilasi DULU di latar belakang
  // (KHR_parallel_shader_compile) dan tekstur diunggah di waktu tenang, baru
  // potongan boleh naik ke detail. Tanpa ini kompilasinya terjadi saat level
  // dekat pertama kali tampak — persis saat pengguna zoom — dan satu program
  // bisa memblokir ±0,5 dtk. Ditunggu sampai BENAR-BENAR selesai (batas
  // tunggu terukur memberi jeda GPU 1,6–4,2 dtk), dan baru DIMULAI saat kamera
  // diam. Material dipakai bersama antar potongan dan blok, jadi sesudah
  // potongan pertama sebuah livery, kompilasinya praktis seketika.
  useEffect(() => {
    if (!near) return;
    for (const id of live) {
      const entry = entries.current.get(id);
      const group = chunkRefs.current.get(id);
      // Sudah siap atau sedang disiapkan: jangan dimulai ulang. (Dulu tiap
      // potongan baru membatalkan & memulai ulang semua yang masih menunggu.)
      if (!entry || !group || entry.ready || preparing.has(entry)) continue;
      preparing.add(entry);
      const stale = () => entries.current.get(id) !== entry;
      trackCompile(whenQuiet().then(() => (stale() ? undefined : gl.compileAsync(group, camera, scene))))
        .catch(() => undefined)
        .then(() => warmTextures(gl, near))
        .then(() => {
          if (stale()) return;
          entry.ready = true;
          invalidate();
        });
    }
  }, [live, near, gl, scene, camera, invalidate]);

  if (items.length === 0) return null;

  // Model detail belum termuat, atau dimatikan user: satu level saja.
  if (!near) {
    return (
      <>
        {far.map((part) => (
          <InstancedLayer key={part.name} block={block} items={items} part={part} pickable bodyPaint={bodyPaint} />
        ))}
      </>
    );
  }

  return (
    <>
      {/* Layer jauh selalu ada di scene graph — picking meraycast mesh ini apa
          pun level yang sedang tampak, dan kotak sederhana jauh lebih murah
          diraycast daripada puluhan ribu segitiga per instance. Kontainer yang
          sedang detail disembunyikan per instance (farCtl). */}
      {far.map((part) => (
        <InstancedLayer key={part.name} block={block} items={items} part={part} pickable bodyPaint={bodyPaint} farCtl={farCtl} />
      ))}
      {chunks.map((ch) => (
        <group
          key={ch.id}
          visible={false}
          ref={(el) => {
            if (el) chunkRefs.current.set(ch.id, el);
            else chunkRefs.current.delete(ch.id);
          }}
        >
          {live.has(ch.id) &&
            near.map((part) => <InstancedLayer key={part.name} block={block} items={ch.items} part={part} ownColors={nearOwnColors} />)}
        </group>
      ))}
    </>
  );
});

/**
 * Versi DEPO (cara lama, sebelum LOD per potongan): satu kelompok = satu
 * entri LOD selebar blok, model detailnya dipasang & shadernya dikompilasi
 * sejak dimuat, dan registry memilih 4 blok terdekat (mode 'blocks').
 */
const ContainerStackBlock = memo(function ContainerStackBlock({ block, items, far, near, nearOwnColors = false, bodyPaint }: StackProps) {
  const farRef = useRef<THREE.Group>(null);
  const nearRef = useRef<THREE.Group>(null);
  const invalidate = useThree((s) => s.invalidate);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);

  useEffect(() => {
    const farGroup = farRef.current;
    const nearGroup = nearRef.current;
    if (!farGroup || !nearGroup) return;
    invalidate();
    let unregister: (() => void) | null = null;
    let cancelled = false;
    // Shader dikompilasi di latar belakang saat kamera diam, tekstur diunggah
    // di waktu tenang, BARU blok boleh naik ke detail (lihat ContainerStack).
    trackCompile(whenQuiet().then(() => (cancelled ? undefined : gl.compileAsync(nearGroup, camera, scene))))
      .catch(() => undefined)
      .then(() => (near ? warmTextures(gl, near) : undefined))
      .then(() => {
        if (cancelled) return;
        unregister = registerLod({
          key: block.id,
          count: items.length,
          near: nearGroup,
          setFar: (visible) => {
            farGroup.visible = visible;
          },
          bounds: blockBounds(block),
          ready: true,
          request: () => undefined,
        });
        invalidate();
      });
    return () => {
      cancelled = true;
      unregister?.();
      nearGroup.visible = false;
      farGroup.visible = true;
    };
  }, [block, items, near, invalidate, gl, scene, camera]);

  if (items.length === 0) return null;

  if (!near) {
    return (
      <>
        {far.map((part) => (
          <InstancedLayer key={part.name} block={block} items={items} part={part} pickable bodyPaint={bodyPaint} />
        ))}
      </>
    );
  }

  return (
    <>
      <group ref={farRef}>
        {far.map((part) => (
          <InstancedLayer key={part.name} block={block} items={items} part={part} pickable bodyPaint={bodyPaint} />
        ))}
      </group>
      <group ref={nearRef} visible={false}>
        {near.map((part) => (
          <InstancedLayer key={part.name} block={block} items={items} part={part} ownColors={nearOwnColors} />
        ))}
      </group>
    </>
  );
});

/** Satu useFrame untuk seluruh lapangan, bukan satu per blok. */
function LodDriver() {
  const invalidate = useThree((s) => s.invalidate);
  useFrame(({ camera }) => {
    // frameloop="demand": kalau ada blok yang berganti level, minta satu
    // frame lagi supaya perubahannya benar-benar tergambar.
    if (updateLod(camera)) invalidate();
  });
  return null;
}

type Kind = 'gp' | 'reefer' | 'tank';
type Group = { key: string; kind: Kind; size: 20 | 40; livery: Livery | null; openTop: boolean; items: YardContainer[] };

function Blocks({ models, real }: { models: DetailModels | null; real: boolean }) {
  const data = useYardView();
  const far = useFarAssets();
  const resolve = useLivery((s) => s.resolve);

  // Saat pewarnaan dimatikan, level dekat memakai varian TANPA normalisasi:
  // cat asli asetnya sendiri, termasuk aset yang catnya lebih dari satu warna
  // seperti tank bertabung putih berangka biru. Level jauh tetap prosedural,
  // jadi ia menerima warna cat itu lewat instanceColor (lihat ASSET_COLOR).
  const apaAdanya = useYard((s) => s.colorMode) === 'none';
  // Kalau varian apa-adanya belum sempat dibangun, pakai yang bertint dulu —
  // lebih baik warnanya meleset satu frame daripada kontainernya hilang.
  const detail = models ? (apaAdanya ? (models.plain ?? models.tinted) : models.tinted) : null;
  const pakaiWarnaAset = apaAdanya && models?.plain != null;
  const useLiveries = real && models != null;

  // Kontainer dipisah per (jenis, ukuran) karena tiap kelompok punya geometri
  // sendiri, dan — untuk kontainer realistis — per LIVERY dari master
  // YARD_LIVERY (prefix nomor kontainer → merek), karena tiap merek punya
  // atlas marka dan cat sendiri. Tank tetap aset lamanya, tanpa livery.
  // Dipakai ulang antar perubahan data: saat RTG mengangkat atau menaruh satu
  // kontainer, data lapangan berganti dan SEMUA blok & kelompok dibuat ulang —
  // padahal isinya sama. Lapisan instanced yang menerima array/objek baru
  // membangun ulang geometri bernomor, matriks, dan mesh-nya, dan seluruh
  // lapangan berkedip seperti dimuat ulang. Di sini blok yang bentuknya sama
  // dan kelompok yang isinya sama (objek kontainer yang sama, urutan sama)
  // mendapat referensi LAMA, jadi hanya kelompok yang benar-benar berubah
  // yang dibangun ulang.
  const stable = useRef({ blocks: new Map<string, { key: string; block: YardBlock }>(), items: new Map<string, YardContainer[]>() });
  const split = useMemo(
    () =>
      (data?.blocks ?? []).map((raw) => {
        const bKey = [raw.id, raw.originX, raw.originZ, raw.rot, raw.slots, raw.rows, raw.tiers, raw.slotStart, raw.truckLane, raw.slotStep].join('|');
        const prevB = stable.current.blocks.get(raw.id);
        // Blok lama dipakai untuk penempatan (posisi/rotasi/ukuran); isinya
        // dibaca dari kelompok di bawah, bukan dari block.containers.
        const block = prevB && prevB.key === bKey ? prevB.block : raw;
        stable.current.blocks.set(raw.id, { key: bKey, block });
        const groups = new Map<string, Group>();
        for (const c of raw.containers) {
          const kind = kindOf(c) as Kind;
          const size: 20 | 40 = kind === 'tank' ? 20 : c.size === 40 ? 40 : 20;
          // Tank hanya memakai livery bermodel TANK (tank realistis); tank
          // lain tetap aset GLB lamanya.
          const found = useLiveries ? resolve(c) : null;
          const livery = kind === 'tank' ? (found?.model === 'TANK' ? found : null) : found;
          // Open top (22U1 …) punya geometri sendiri: atap terpal.
          const openTop = kind === 'gp' && isOpenTop(c);
          const key = `${kind}${size}${openTop ? 'ot' : ''}|${livery?.code ?? ''}`;
          const g = groups.get(key);
          if (g) g.items.push(c);
          else groups.set(key, { key, kind, size, livery, openTop, items: [c] });
        }
        for (const g of groups.values()) {
          const k = `${raw.id}|${g.key}`;
          const prev = stable.current.items.get(k);
          if (prev && prev.length === g.items.length && prev.every((x, i) => x === g.items[i])) g.items = prev;
          else stable.current.items.set(k, g.items);
        }
        return { block, groups: [...groups.values()], chunkSlots: chunkSlotsFor(raw.slots, raw.containers.length) };
      }),
    [data, resolve, useLiveries],
  );
  // Depo memakai cara lama (4 blok terdekat), terminal anggaran ±300 kontainer.
  const perBlock = data != null && data.meta.site?.type !== 'terminal';
  useEffect(() => setLodMode(perBlock ? 'blocks' : 'budget'), [perBlock]);
  const Stack = perBlock ? ContainerStackBlock : ContainerStack;
  const eager = useMemo(() => (data?.blocks ?? []).reduce((n, b) => n + b.containers.length, 0) <= LOD_EAGER_MAX, [data]);

  // Model realistis per livery dibangun bertahap (modelWarmup): kelompok yang
  // modelnya belum siap tampil dengan level jauh dulu, lalu naik ke detail
  // begitu selesai — bukan semua livery sekaligus dalam satu render (long
  // task 1–2,5 dtk saat halaman dibuka).
  const [, bump] = useState(0);
  useEffect(() => onModelBuilt(() => bump((n) => n + 1)), []);

  const nearFor = (g: Group, block: YardBlock): ModelPart[] | null => {
    // Blok terdekat ke kamera dibangun lebih dulu (lihat modelWarmup).
    const prio = blockPriority(block);
    if (!detail) return null;
    const variant = apaAdanya ? 'plain' : 'tint';
    if (useLiveries && g.kind === 'tank' && g.livery) {
      const liv = g.livery;
      const build = () => realisticTankModel(variant, liv);
      return ensureModel(`tank|${variant}|${liveryKey(liv)}`, build, prio) ? build().parts20 : null;
    }
    if (useLiveries && g.kind !== 'tank') {
      const liv = g.livery ?? undefined;
      const build = () =>
        g.kind === 'gp' ? realisticContainerModel(variant, liv, 'yard', g.openTop) : realisticReeferModel(variant, liv);
      const key = `${g.kind}|${variant}|${liv ? liveryKey(liv) : '-'}|${g.openTop}`;
      if (!ensureModel(key, build, prio)) return null;
      const model = build();
      return g.size === 40 ? model.parts40! : model.parts20;
    }
    const set = g.kind === 'gp' ? detail.container : g.kind === 'reefer' ? detail.reefer : detail.tank;
    return (g.size === 40 && set.parts40) || set.parts20;
  };

  return (
    <group>
      {split.map(({ block, groups, chunkSlots }) => (
        <group key={block.id}>
          {groups.map((g) => {
            const realistic = useLiveries && (g.kind !== 'tank' || g.livery != null);
            return (
              <Stack
                key={g.key}
                block={block}
                items={g.items}
                far={far[`${g.kind}${g.size}` as keyof typeof far]}
                near={nearFor(g, block)}
                nearOwnColors={realistic ? apaAdanya : pakaiWarnaAset}
                bodyPaint={realistic ? g.livery?.bodyColor : undefined}
                chunkSlots={chunkSlots}
                eager={eager}
              />
            );
          })}
        </group>
      ))}
    </group>
  );
}

function DetailedBlocks() {
  const plainNeeded = useYard((s) => s.colorMode) === 'none';
  const real = useYard((s) => s.options.containerStyle) === 'real';
  return <Blocks models={useDetailModels(plainNeeded)} real={real} />;
}

export function YardContainers() {
  const detail = useYard((s) => s.options.detail);
  // Editor terbuka: kontainer disembunyikan supaya kisi slot dan alat
  // terlihat. Disembunyikan lewat `visible`, bukan dilepas dari scene —
  // melepasnya berarti mengunggah ulang seluruh matriks instance saat editor
  // ditutup, dan di lapangan demo itu terasa.
  const editing = useEditor((s) => s.open);
  const invalidate = useThree((s) => s.invalidate);

  // Master livery (prefix → merek) dimuat sekali; logo berkas yang selesai
  // dimuat belakangan meminta satu frame baru (frameloop "demand").
  useEffect(() => {
    void useLivery.getState().load();
    marksListeners.add(invalidate);
    return () => {
      marksListeners.delete(invalidate);
    };
  }, [invalidate]);

  return (
    <group visible={!editing}>
      <LodDriver />
      {detail ? (
        // Selama kedua GLB masih diunduh, lapangan sudah tampil penuh dengan
        // geometri prosedural — tidak ada layar kosong.
        <Suspense fallback={<Blocks models={null} real={false} />}>
          <DetailedBlocks />
        </Suspense>
      ) : (
        <Blocks models={null} real={false} />
      )}
    </group>
  );
}
