'use client';

import { Suspense, useEffect, useMemo } from 'react';
import { PITCH } from '@/lib/constants';
import { notifySearchProviders, registerSearchProvider } from '@/lib/searchProviders';
import { useYard } from '@/store/useYard';
import { useYardView } from '@/store/useYardView';
import { allEntryNumbers, findEntry, onEntriesChange } from '../lib/searchIndex';
import { cranePositions, quayFrame, vesselPose, WATER_Y, yardBounds } from '../lib/layout';
import type { Vessel } from '../lib/types';
import type { YardContainer } from '@/lib/types';
import { useDermaga } from '../store/useDermaga';
import { AssetBoundary } from './AssetBoundary';
import { PortTraffic } from './PortTraffic';
import { Quay } from './Quay';
import { Sea } from './Sea';
import { shipFit } from './shipModel';
import { deckPairs } from '../lib/shipFit';
import { StsCrane } from './StsCrane';
import { Vessel as VesselView } from './Vessel';

/** Data kapal & crane disegarkan tiap menit (bongkar-muat berjalan). */
const REFRESH_MS = 60_000;
/** Lantai dermaga diperpanjang melewati dermaga pertama/terakhir (m). */
const QUAY_MARGIN = 40;

/**
 * Akar tampilan dermaga — satu-satunya titik pasang di YardScene.
 *
 * Tidak menggambar apa pun sampai server menjawab enabled:true (saklar
 * DERMAGA_ENABLED di .env). Posisi dermaga diturunkan dari kotak pembatas
 * lapangan: sejajar sumbu X di sisi -Z, jadi tidak ada yang perlu diatur di
 * tata letak lapangan.
 */
/** Data minimum kontainer dari rencana crane (bila tidak ada di ITEM kapal). */
function jobCtr(v: Vessel, j: Vessel['jobs'][number]): YardContainer {
  return {
    no: j.no, size: j.size, type: 'gp', status: 'full', line: j.line, block: j.block ?? '—', bay: -1, row: -1, tier: 0,
    weightKg: 0, vessel: v.name, inDate: '—', filled: true, damaged: false, reefer: false, dangerous: false,
    typeCode: j.size === 40 ? 'HC' : 'GP', isoCode: j.size === 40 ? '45G1' : '22G1',
  };
}

/** Y dunia puncak tumpukan kontainer dek tertinggi (titik ambil spreader). */
function deckTop(v: Vessel) {
  const pairs = deckPairs(v.onboard);
  const fit = shipFit(v.loa, v.beam, v.draft, pairs);
  const tiers = Math.max(0, ...v.onboard.filter((o) => o.tier >= 80).map((o) => (o.tier - 82) / 2 + 1));
  return WATER_Y + fit.deckBase + tiers * 2.9;
}

export function Dermaga() {
  const data = useDermaga((s) => s.data);
  const load = useDermaga((s) => s.load);
  const enabled = data?.enabled === true;
  const yard = useYardView();

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [enabled, load]);

  // Kotak cari HUD: kontainer di atas kapal ikut dicari (setelah lapangan).
  useEffect(() => {
    if (!enabled) return;
    const unregister = registerSearchProvider({
      search: (q) => {
        const e = findEntry(q);
        if (!e) return null;
        return {
          no: e.no,
          where: e.where,
          focus: () => {
            useYard.getState().flyTo(e.x, e.z, 45);
            useDermaga.getState().mark(e.drawn ? e.no : null);
          },
          details: () => useYard.getState().select(e.ctr),
          clear: () => useDermaga.getState().mark(null),
        };
      },
      suggestions: allEntryNumbers,
    });
    const off = onEntriesChange(notifySearchProviders);
    return () => {
      unregister();
      off();
      useDermaga.getState().mark(null);
    };
  }, [enabled]);

  const bounds = useMemo(() => (yard ? yardBounds(yard.blocks, PITCH) : null), [yard]);
  const q = useMemo(() => (bounds && data ? quayFrame(bounds, data.berths) : null), [bounds, data]);

  const cranes = useMemo(() => {
    if (!data || !q) return [];
    // Portal aset STS selebar 27 m: beri jarak antar crane 32 m.
    const pos = cranePositions(data.cranes, data.vessels, 32);
    return data.cranes.map((c, i) => {
      const m = pos.get(c.code) ?? (c.from + c.to) / 2;
      // Kapal di depan crane: untuk titik ambil spreader.
      const v = data.vessels.find((x) => m >= x.from && m <= x.to);
      const p = v ? vesselPose(v, q) : null;
      // Kontainer yang diangkat crane ini: pekerjaannya yang belum selesai
      // (CORE_ASSIGNED_PLAN_CTR). Tanpa data angkat = kosong = crane diam.
      const work: YardContainer[] = v
        ? v.jobs.filter((j) => j.cc === c.code).map((j) => v.onboard.find((o) => o.no === j.no)?.ctr ?? jobCtr(v, j))
        : [];
      return {
        code: c.code,
        meter: m,
        index: i,
        work,
        // Puncak tumpukan dek tertinggi kapal itu (aset + kontainer dari ITEM).
        deckY: v ? deckTop(v) : null,
        z: p ? p.z : null,
      };
    });
  }, [data, q]);

  const craneMeter = useMemo(() => new Map(cranes.map((c) => [c.code, c.meter])), [cranes]);

  const x0 = q ? q.x(q.minM - QUAY_MARGIN) : 0;
  const x1 = q ? q.x(q.maxM + QUAY_MARGIN) : 0;
  useEffect(() => {
    useDermaga.getState().setQuayGeom(enabled && q ? { q, x0, x1 } : null);
  }, [enabled, q, x0, x1]);

  if (!enabled || !q || !data) return null;

  return (
    <group name="dermaga">
      <Sea q={q} quayX0={x0} quayX1={x1} />
      <Quay q={q} berths={data.berths} x0={x0} x1={x1} />
      {/* Jalan gate ─ blok ─ dermaga dan siklus truk bongkar-muat (aset truk GLB). */}
      <AssetBoundary name="truck_tractor.glb">
        <Suspense fallback={null}>
          <PortTraffic q={q} data={data} craneMeter={craneMeter} />
        </Suspense>
      </AssetBoundary>
      {/* Aset kapal (21 MB) dimuat tersendiri: dermaga & crane tampil lebih dulu. */}
      <AssetBoundary name="container_ship.glb">
      <Suspense fallback={null}>
        {data.vessels.map((v) => (
          <VesselView key={v.id} v={v} q={q} />
        ))}
      </Suspense>
      </AssetBoundary>
      {/* Aset GLB crane dimuat tersendiri: tidak menahan dermaga/lapangan. */}
      <AssetBoundary name="sts_crane.glb">
      <Suspense fallback={null}>
      {cranes.map((c) => (
        <StsCrane key={c.code} code={c.code} meter={c.meter} q={q} index={c.index} vesselDeckY={c.deckY} vesselZ={c.z} work={c.work} />
      ))}
      </Suspense>
      </AssetBoundary>
    </group>
  );
}
