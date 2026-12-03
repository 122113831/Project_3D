'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { useLivery } from '@/store/useLivery';
import { useYard } from '@/store/useYard';
import { RAIL_GAUGE, RAIL_SEA_OFFSET, rowZ, WATER_Y, type QuayFrame, vesselPose } from '../lib/layout';
import { deckCountInPair, hatchPlan, HOLD_FLOOR, holdBoxes, pairLabel } from '../lib/hatch';
import { bayCell, bayCenterX, deckPairs } from '../lib/shipFit';
import type { OnboardBox, Vessel as VesselData } from '../lib/types';
import { useDermaga } from '../store/useDermaga';
import { setVesselCenter, setVesselEntries, type ShipEntry } from '../lib/searchIndex';
import { SUNKEN } from './order';
import { foldedPieces, hullMaterialFor, SHIP_ASSET, shipFit, useShipModel, type ShipFit, type ShipPiece } from './shipModel';
import { DeckContainers, type DeckBox } from './DeckContainers';
import { setHoles, withHoles, type HoleBox } from './holes';
import { BOTTOM_TAPER, OpenHatch } from './OpenHatch';

/** Jarak tepi tutup palka yang diletakkan di dermaga dari rel darat crane (m). */
const COVER_CLEAR = 3;
/** Daftar kosong yang stabil (selector zustand tidak boleh membuat array baru tiap render). */
const NO_PAIRS: number[] = [];

/** Ukuran kontainer ISO (m). */
const LEN20 = 6.06;
const LEN40 = 12.19;
const H_STD = 2.59;
const H_HC = 2.9;

/**
 * Setengah lebar lambung di titik x (lokal, +X = haluan) — pendekatan bentuk
 * lambung untuk titik ikat tali tambat.
 */
function halfBeam(x: number, loa: number, beam: number) {
  const t = (x + loa / 2) / loa;
  if (t < 0.04) return (beam / 2) * (0.86 + 0.14 * (t / 0.04));
  if (t <= 0.7) return beam / 2;
  const u = Math.min(1, (t - 0.7) / 0.3);
  return (beam / 2) * Math.pow(Math.max(0, 1 - Math.pow(u, 2.1)), 0.55);
}

type Placed = { x: number; y: number; z: number; len: number; h: number; color: string; src: OnboardBox };

/**
 * Kontainer dek di posisi bay-row-tier aslinya (lokal kapal, y relatif muka
 * air). Kontainer palka (tier < 80) tidak digambar: tertutup tutup palka.
 */
/**
 * Kontainer dek di posisi bay-row-tier aslinya (lokal kapal, y relatif muka
 * air). Tiap pasangan bay mengisi satu SEL ruang muat aset — di antara dua
 * sekat — jadi kontainer tidak menembus rak (lib/shipFit). Kontainer palka
 * (tier < 80) tidak digambar: tertutup tutup palka.
 */
function placeBoxes(v: VesselData, fit: ShipFit, colorOf: (o: OnboardBox) => string): Placed[] {
  const hasCenter = v.bays.some((b) => b.rowsDeck % 2 === 1) || v.onboard.some((o) => o.row === 0);
  const deck = v.onboard.filter((o) => o.tier >= 80);
  // Tumpukan rapat: alas tiap tier = jumlah tinggi SEBENARNYA tier di bawahnya
  // dalam kolom yang sama (pasangan bay × row). Dulu satu pitch high cube
  // (2,92 m) dipakai untuk semua, sehingga kontainer standar 2,59 m tampak
  // mengambang 33 cm di atas tier bawahnya. Tier kosong di tengah kolom
  // dihitung setinggi kontainer standar.
  const column = (o: OnboardBox) => `${Math.floor((o.bay - 1) / 4)}:${o.row}`;
  const level = (o: OnboardBox) => Math.max(0, Math.round((o.tier - 82) / 2));
  const heights = new Map<string, number[]>();
  for (const o of deck) {
    const hs = heights.get(column(o)) ?? [];
    const l = level(o);
    hs[l] = Math.max(hs[l] ?? 0, o.high ? H_HC : H_STD);
    heights.set(column(o), hs);
  }
  const GAP = 0.01; // sambungan twistlock: rapat tanpa z-fighting
  const baseOf = (o: OnboardBox) => {
    const hs = heights.get(column(o)) ?? [];
    let y = 0;
    for (let l = 0; l < level(o); l++) y += (hs[l] ?? H_STD) + GAP;
    return y;
  };
  const out: Placed[] = [];
  for (const o of deck) {
    const x = bayCenterX(fit, o.bay, o.size);
    const cell = bayCell(fit, o.bay);
    if (x === null || !cell) continue;
    const h = o.high ? H_HC : H_STD;
    const z = rowZ(o.row, hasCenter);
    // Pengaman: baris yang tidak muat di lebar lambung sel ini tidak digambar
    // (lebih baik hilang dari gambar daripada menembus sisi lambung).
    // Margin kecil saja: lebar sel diukur di titik tersempitnya, jadi baris
    // terluar yang masih muat (mis. GRAPHENE row 05, sisa ±0,1 m) tetap digambar.
    if (Math.abs(z) + 1.22 > cell.half + 0.02) continue;
    out.push({
      x,
      // Alas per sel (sel haluan lebih tinggi dari badan sejajar).
      y: cell.deck + baseOf(o) + h / 2,
      z,
      len: (o.size === 40 ? LEN40 : LEN20) * fit.boxScaleX,
      h,
      color: colorOf(o),
      src: o,
    });
  }
  return out;
}

/** Material lambung bernama kapal, siap tampil setelah teksturnya diunggah. */
function useHullMaterial(pieces: ShipPiece[] | null, name: string) {
  const gl = useThree((s) => s.gl);
  const base = pieces?.find((p) => p.material.name === 'Hull')?.material ?? null;
  const [ready, setReady] = useState<THREE.Material | null>(null);
  useEffect(() => {
    if (!base) return;
    const mat = hullMaterialFor(base, name);
    // Lubang shader untuk membuka palka, dipasang SEBELUM material pertama
    // kali dikompilasi (membuka/menutup palka kemudian hanya mengubah uniform).
    withHoles(mat);
    const map = (mat as THREE.MeshStandardMaterial).map;
    // Unggah tekstur nama di frame tersendiri (bukan di frame kapal pertama tampil).
    const id = requestAnimationFrame(() => {
      if (map) gl.initTexture(map);
      setReady(mat);
    });
    return () => cancelAnimationFrame(id);
  }, [gl, base, name]);
  return ready;
}

/**
 * Satu kapal kontainer di tambatan, memakai aset container_ship.glb
 * (shipModel.ts) tanpa muatan bawaannya. Ukuran aset mengikuti data (shipFit):
 * panjang = LOA, lebar = beam, tinggi proporsional, sarat dibatasi supaya
 * tidak tampak tenggelam. Tulisan "MRC" di lambung diganti nama kapal.
 *
 * Kontainer dek dari tabel ITEM (status 56 muatan / 01 bongkaran) digambar
 * di slot bay-row-tier aslinya dengan warna livery yang sama dengan lapangan.
 */
export function Vessel({ v, q }: { v: VesselData; q: QuayFrame }) {
  const pieces = useShipModel();
  const hull = useHullMaterial(pieces, v.name);
  const resolve = useLivery((s) => s.resolve);
  const picked = useDermaga((s) => s.picked);
  const isPicked = picked?.kind === 'vessel' && picked.id === v.id;
  const marked = useDermaga((s) => s.marked);
  const pose = useMemo(() => vesselPose(v, q), [v, q]);
  const pairs = useMemo(() => deckPairs(v.onboard), [v.onboard]);
  const fit = useMemo(() => shipFit(v.loa, v.beam, v.draft, pairs), [v.loa, v.beam, v.draft, pairs]);
  // Geometri lambung dengan sel ruang muat yang dilipat (dipakai bersama per pola).
  const shipPieces = useMemo(() => (pieces ? foldedPieces(pieces, fit.folded) : null), [pieces, fit.folded]);
  const topY = SHIP_ASSET.height * fit.sy - fit.draft;

  const boxes = useMemo(
    () => placeBoxes(v, fit, (o) => resolve({ no: o.no, line: o.line, type: o.type, status: o.status })?.bodyColor ?? '#8a8f94'),
    [v, fit, resolve],
  );
  const deck = useMemo<DeckBox[]>(() => boxes.map((b) => ({ x: b.x, y: b.y, z: b.z, len: b.len, h: b.h, color: b.color, ctr: b.src.ctr })), [boxes]);

  // Indeks pencarian: posisi DUNIA tiap kontainer kapal ini (kotak cari HUD).
  useEffect(() => {
    const c = Math.cos(pose.yaw), sn = Math.sin(pose.yaw);
    const world = (x: number, y: number, z: number) => ({ x: pose.x + x * c + z * sn, y: WATER_Y + y, z: pose.z - x * sn + z * c });
    const where = (o: OnboardBox, hold: boolean) =>
      `${v.name} · bay ${String(o.bay).padStart(2, '0')} · row ${String(o.row).padStart(2, '0')} · tier ${o.tier}${hold ? ' (hold)' : ''}`;
    const drawn = new Set(boxes.map((b) => b.src));
    const entries: ShipEntry[] = [
      ...boxes.map((b) => ({ no: b.src.no, vessel: v.name, where: where(b.src, false), ...world(b.x, b.y, b.z), drawn: true, ctr: b.src.ctr })),
      ...v.onboard
        .filter((o) => !drawn.has(o))
        .map((o) => ({ no: o.no, vessel: v.name, where: where(o, o.tier < 80), ...world(0, fit.deckBase, 0), drawn: false, ctr: o.ctr })),
    ];
    setVesselEntries(v.id, entries);
    return () => setVesselEntries(v.id, null);
  }, [boxes, pose, fit.deckBase, v.id, v.name, v.onboard]);
  useEffect(() => {
    setVesselCenter(v.id, { x: pose.x, z: pose.z, loa: pose.loa });
    return () => setVesselCenter(v.id, null);
  }, [v.id, pose]);
  const markBox = marked ? boxes.find((b) => b.src.no === marked) ?? null : null;

  // --- palka: otomatis di bay yang dikerjakan crane, manual lewat klik ---
  const invalidate = useThree((s) => s.invalidate);
  const manualPairs = useDermaga((s) => s.manualHatch[v.id] ?? NO_PAIRS);
  const plan = useMemo(() => hatchPlan(v, fit.cells.length, manualPairs), [v, fit.cells.length, manualPairs]);
  // Palka yang baru DITUTUP tetap dipasang sampai tutupnya kembali duduk di
  // palka (animasi mundur di OpenHatch), baru isinya disembunyikan.
  //
  // Dicatat DI RENDER yang sama (bukan di efek): dengan efek, palka yang baru
  // ditutup sempat hilang satu render lalu dipasang ulang dalam keadaan
  // "sudah duduk", sehingga animasi tutupnya selesai seketika.
  const shown = useRef<Set<number>>(new Set());
  const [, bumpShown] = useState(0);
  for (const h of plan.open) shown.current.add(h.pair);
  const visibleKey = [...shown.current].sort((a, b) => a - b).join(',');
  const visible = useMemo(() => (visibleKey ? visibleKey.split(',').map(Number) : []), [visibleKey]);
  const finishClosing = (pair: number) => {
    if (plan.open.some((h) => h.pair === pair)) return; // dibuka lagi sebelum selesai
    shown.current.delete(pair);
    bumpShown((n) => n + 1);
  };
  const groupRef = useRef<THREE.Group>(null);
  const yawC = Math.cos(pose.yaw), yawS = Math.sin(pose.yaw);
  const toWorldXZ = (x: number, z: number): [number, number] => [pose.x + x * yawC + z * yawS, pose.z - x * yawS + z * yawC];

  // Lubang shader: tutup palka di lambung + air di dalam palka yang terbuka.
  useEffect(() => {
    if (!hull) return;
    const hullBoxes: HoleBox[] = [];
    const waterBoxes: HoleBox[] = [];
    const box = (x0: number, x1: number, zh: number, y0: number, y1: number): HoleBox => {
      const [ax, az] = toWorldXZ(x0, -zh);
      const [bx, bz] = toWorldXZ(x1, zh);
      return { min: [Math.min(ax, bx), y0, Math.min(az, bz)], max: [Math.max(ax, bx), y1, Math.max(az, bz)] };
    };
    for (const pair of visible) {
      const cell = fit.cells[pair];
      if (!cell) continue;
      // Lambung: hanya tutup palka di antara sekat (sisi lambung tetap utuh).
      hullBoxes.push(box(cell.a + 0.45, cell.b - 0.45, cell.half - 1.1, WATER_Y + cell.deck - 1.2, WATER_Y + cell.deck + 6));
      // Air: selebar dinding palka di garis air (dinding meruncing ke bawah,
      // OpenHatch). Lebih lebar dari itu air di luar lambung ikut hilang.
      const floor = HOLD_FLOOR * fit.sy - fit.draft;
      const t = (0 - (floor - 0.3)) / (cell.deck + 0.6 - (floor - 0.3));
      const atWater = cell.half - 1.1 - BOTTOM_TAPER * (1 - t);
      waterBoxes.push(box(cell.a + 0.45, cell.b - 0.45, atWater - 0.05, -60, 60));
    }
    setHoles(hull, hullBoxes);
    useDermaga.getState().setWaterHoles(v.id, waterBoxes);
    invalidate();
  }, [hull, visible, pose, fit, v.id, invalidate]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => useDermaga.getState().setWaterHoles(v.id, []), [v.id]);

  const holds = useMemo(
    () =>
      visible.filter((pair) => fit.cells[pair]).map((pair) => {
        const cell = fit.cells[pair];
        const list = holdBoxes(v, fit, pair, (bay, size) => bayCenterX(fit, bay, size)).map((b) => ({
          x: b.x, y: b.y, z: b.z, len: b.len, h: b.h,
          color: resolve({ no: b.box.no, line: b.box.line, type: b.box.type, status: b.box.status })?.bodyColor ?? '#8a8f94',
          ctr: b.box.ctr,
        }));
        // Tutup palka diletakkan di lantai dermaga DI LUAR jalur crane, dengan
        // arah yang sama seperti di kapal (tidak diputar): sisi panjangnya
        // (selebar mulut palka, 23–28 m) tegak lurus dermaga, tepi dekatnya
        // COVER_CLEAR m di belakang rel darat. Searah dermaga panjangnya hanya
        // sepanjang sel (±12,5 m) — lebih pendek dari jarak antar palka, jadi
        // tutup palka bersebelahan tidak saling menimpa walau semua dibuka.
        // Kapal lebar (tutup > ±25 m) melewati tepi darat apron ke tanah —
        // tetap darat, dan tetap di luar jalur crane.
        const wx = toWorldXZ((cell.a + cell.b) / 2, 0)[0];
        const coverHalf = cell.half - 1.1;
        const landRail = q.edgeZ + RAIL_SEA_OFFSET + RAIL_GAUGE;
        const wz = landRail + COVER_CLEAR + coverHalf;
        const dx = wx - pose.x, dz = wz - pose.z;
        const target: [number, number, number] = [dx * yawC - dz * yawS, 0.56 - WATER_Y, dx * yawS + dz * yawC];
        // Semua tutup diletakkan di dermaga, termasuk catatan HATCH_MOVES
        // LAND_SHIP_CRANE = S: menumpuknya di atas palka sebelah terlihat seperti
        // palka dobel. Asal catatannya tetap tampil di dashboard kapal.
        return { pair, cell, list, target };
      }),
    [visible, v, fit, resolve, q.edgeZ, pose], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return; // seret = orbit, bukan klik
    e.stopPropagation();
    // Klik kontainer ditangani DeckContainers (panel detail lapangan) dan
    // tidak sampai ke sini. Klik tutup palka = buka/tutup palka itu SAJA
    // (dashboard kapal tidak dibuka); klik bagian kapal lain = dashboard kapal.
    const st = useDermaga.getState();
    const g = groupRef.current;
    if (g) {
      const p = g.worldToLocal(e.point.clone());
      // Tutup palka, atau bagian dalam palka yang terbuka (dinding/lantai).
      const k = fit.cells.findIndex((c) => p.x >= c.a && p.x <= c.b && Math.abs(p.z) < c.half - 1.1);
      if (k >= 0) {
        const label = pairLabel(k);
        const open = plan.open.find((h) => h.pair === k);
        const n = deckCountInPair(v.onboard, k);
        if (open && open.record && !open.manual) {
          const r = open.record;
          const when = r.at ? new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
          st.setNotice({ vesselId: v.id, text: `Hatch ${label} is open per HATCH_MOVES${r.crane ? ` (${r.crane}${when ? ', ' + when : ''})` : ''}.` });
        } else if (n > 0 && !manualPairs.includes(k)) {
          st.setNotice({ vesselId: v.id, text: `Hatch ${label} stays closed: ${n} deck container(s) must be discharged first.` });
        } else {
          st.toggleHatch(v.id, k);
        }
        return;
      }
    }
    st.pick({ kind: 'vessel', id: v.id });
  };

  if (!shipPieces || !hull) return null;
  return (
    <>
      <Moorings pose={pose} q={q} deckY={fit.deckBase - 0.6} houseX={-pose.loa * 0.3} />
      <group ref={groupRef} position={[pose.x, WATER_Y, pose.z]} rotation-y={pose.yaw} onClick={onClick}>
        {/* Lunas di -draft; seluruh aset digambar SUNKEN (lihat order.ts). */}
        <group position-y={-fit.draft} scale={[fit.sx, fit.sy, fit.sz]}>
          {shipPieces.map((p, i) => (
            <mesh key={i} geometry={p.geometry} material={p.material.name === 'Hull' ? hull : p.material} renderOrder={SUNKEN} />
          ))}
        </group>
        {/* Kontainer berukuran asli (di luar grup berskala), model realistis seperti di lapangan. */}
        <DeckContainers boxes={deck} onPick={(c) => useYard.getState().select(c)} />
        {/* Palka yang terbuka: dinding, kontainer palka, tutup palka di dermaga. */}
        {holds.map(({ pair, cell, list, target }) => (
          <OpenHatch
            key={pair}
            cell={cell}
            floor={HOLD_FLOOR * fit.sy - fit.draft}
            hatchHalf={cell.half - 1.1}
            boxes={list}
            coverTarget={target}
            onPick={(c) => useYard.getState().select(c)}
            closing={!plan.open.some((h) => h.pair === pair)}
            onClosed={() => finishClosing(pair)}
          />
        ))}
        {/* Penanda hasil pencarian: rangka kuning tembus tumpukan. */}
        {markBox && <SearchMarker x={markBox.x} y={markBox.y} z={markBox.z} len={markBox.len} h={markBox.h} />}
        <Html position={[0, topY + 6, 0]} center zIndexRange={[4, 0]}>
          <button
            type="button"
            onClick={() => useDermaga.getState().pick({ kind: 'vessel', id: v.id })}
            title={`${v.name}: vessel details`}
            aria-pressed={isPicked}
            className={`pointer-events-auto flex cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-md border bg-slate-950/80 px-2 py-1 text-[11px] leading-none text-slate-100 shadow-lg hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-sky-300 ${isPicked ? 'border-sky-300' : 'border-sky-300/40 hover:border-sky-300'}`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-sky-400" aria-hidden />
            <span className="font-bold tracking-wide">{v.name}</span>
            <span className="text-[10px] text-slate-400">{v.berth}</span>
          </button>
        </Html>
      </group>
    </>
  );
}

/** Rangka kuning di sekeliling kontainer yang dicari; selalu terlihat (tanpa uji kedalaman). */
function SearchMarker({ x, y, z, len, h }: { x: number; y: number; z: number; len: number; h: number }) {
  const geo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(len + 0.4, h + 0.4, 2.84)), [len, h]);
  const mat = useMemo(() => new THREE.LineBasicMaterial({ color: '#fcd34d', depthTest: false, transparent: true }), []);
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => mat.dispose(), [mat]);
  return <lineSegments geometry={geo} material={mat} position={[x, y, z]} renderOrder={20} />;
}

/**
 * Tali tambat (head, breast, spring di haluan dan buritan) melengkung ke
 * bollard dermaga, plus tangga kapal (gangway) dari geladak ke dermaga.
 * Dihitung di koordinat dunia; satu geometri gabungan per kapal.
 */
function Moorings({ pose, q, deckY, houseX }: { pose: ReturnType<typeof vesselPose>; q: QuayFrame; deckY: number; houseX: number }) {
  const geo = useMemo(() => {
    const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
    // Sisi lokal yang menghadap dermaga (+Z dunia).
    const side = pose.yaw === 0 ? 1 : -1;
    const toWorld = (xl: number, yl: number, zl: number) =>
      new THREE.Vector3(pose.x + xl * c + zl * s, WATER_Y + yl, pose.z - xl * s + zl * c);
    const bollardY = 0.9;
    const bz = q.edgeZ + 1.4;
    const snap = (x: number) => Math.round(x / 15) * 15;
    const parts: THREE.BufferGeometry[] = [];
    const rope = (a: THREE.Vector3, bx: number) => {
      const b = new THREE.Vector3(snap(bx), bollardY, bz);
      const mid = a.clone().lerp(b, 0.5);
      mid.y -= Math.min(2.5, a.distanceTo(b) * 0.04);
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      parts.push(new THREE.TubeGeometry(curve, 14, 0.11, 5, false));
    };
    const fwd = pose.loa / 2 - 6, aft = -pose.loa / 2 + 5;
    const bowF = toWorld(fwd, deckY + 2.6, side * (halfBeam(fwd, pose.loa, pose.beam) - 0.4));
    const sternF = toWorld(aft, deckY + 0.4, side * (halfBeam(aft, pose.loa, pose.beam) - 0.4));
    const dir = c >= 0 ? 1 : -1; // arah haluan di sumbu X dunia
    // Haluan: 2 head line ke depan, 1 breast, 1 spring ke belakang.
    rope(bowF, bowF.x + dir * 30); rope(bowF.clone().setY(bowF.y - 0.3), bowF.x + dir * 24);
    rope(bowF, bowF.x + dir * 4); rope(bowF, bowF.x - dir * 28);
    // Buritan: cerminnya.
    rope(sternF, sternF.x - dir * 30); rope(sternF.clone().setY(sternF.y - 0.3), sternF.x - dir * 24);
    rope(sternF, sternF.x - dir * 4); rope(sternF, sternF.x + dir * 28);
    // Gangway: dari sisi geladak dekat rumah geladak turun ke lantai dermaga.
    const top = toWorld(houseX + 6, deckY + 0.3, side * (pose.beam / 2 - 0.3));
    const foot = new THREE.Vector3(top.x - dir * 8, 0.15, q.edgeZ + 6);
    const len = top.distanceTo(foot);
    const g = new THREE.BoxGeometry(0.9, 0.15, len);
    g.lookAt(new THREE.Vector3().subVectors(foot, top));
    g.translate((top.x + foot.x) / 2, (top.y + foot.y) / 2, (top.z + foot.z) / 2);
    const ropes = mergeGeometries(parts, false)!;
    parts.forEach((p) => p.dispose());
    return { ropes, gangway: g };
  }, [pose, q, deckY, houseX]);
  const mats = useMemo(
    () => ({
      rope: new THREE.MeshStandardMaterial({ color: '#c8b27a', roughness: 0.9 }),
      gangway: new THREE.MeshStandardMaterial({ color: '#9aa1a6', roughness: 0.5, metalness: 0.6 }),
    }),
    [],
  );
  useEffect(() => () => { geo.ropes.dispose(); geo.gangway.dispose(); }, [geo]);
  useEffect(() => () => { mats.rope.dispose(); mats.gangway.dispose(); }, [mats]);
  return (
    <>
      <mesh geometry={geo.ropes} material={mats.rope} renderOrder={SUNKEN} />
      <mesh geometry={geo.gangway} material={mats.gangway} />
    </>
  );
}
