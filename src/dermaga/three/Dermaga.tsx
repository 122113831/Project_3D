'use client';

import { Suspense, useEffect, useMemo } from 'react';
import { PITCH } from '@/lib/constants';
import { onVesselMove, recallContainer } from '@/lib/liveBus';
import { notifySearchProviders, registerSearchProvider } from '@/lib/searchProviders';
import { useYard } from '@/store/useYard';
import { useYardView } from '@/store/useYardView';
import { allEntryNumbers, findEntry, onEntriesChange } from '../lib/searchIndex';
import { cranePositions, quayFrame, RAIL_SEA_OFFSET, vesselPose, WATER_Y, yardBounds, type QuayFrame } from '../lib/layout';
import { deckPairs } from '../lib/shipFit';
import { applyLive, resolveSts, shipSlotLocal, type StsPoint } from '../lib/stsMove';
import type { Vessel } from '../lib/types';
import { useDermaga } from '../store/useDermaga';
import { useStsLive, type StsJob } from '../store/useStsLive';
import { AssetBoundary } from './AssetBoundary';
import { PortTraffic } from './PortTraffic';
import { Quay } from './Quay';
import { Sea } from './Sea';
import { shipFit } from './shipModel';
import { StsCrane, type StsLiveJob } from './StsCrane';
import { Vessel as VesselView } from './Vessel';

/** Data kapal & crane disegarkan tiap menit (bongkar-muat berjalan). */
const REFRESH_MS = 60_000;
/** Lantai dermaga diperpanjang melewati dermaga pertama/terakhir (m). */
const QUAY_MARGIN = 40;
const NO_GONE: string[] = [];

/**
 * Titik spreader untuk satu posisi kapal, di koordinat crane: gantry = X
 * dunia, troli = Z relatif rel laut, spreader = Y pusat spreader (puncak
 * kontainer + setengah tebal spreader). null = bay di luar kapal.
 */
function shipPoint(v: Vessel, q: QuayFrame, pos: { bay: number; row: number; tier: number }, size: 20 | 40, high: boolean): StsPoint | null {
  const pose = vesselPose(v, q);
  const fit = shipFit(v.loa, v.beam, v.draft, deckPairs(v.onboard));
  const l = shipSlotLocal(v, fit, pos, size, high);
  if (!l) return null;
  const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
  const x = pose.x + l.x * c + l.z * s;
  const z = pose.z - l.x * s + l.z * c;
  // Grup crane berdiri di y 0,2.
  return { gx: x, tz: z - (q.edgeZ + RAIL_SEA_OFFSET), sy: WATER_Y + l.top + 0.4 - 0.2 };
}

/**
 * Akar tampilan dermaga — satu-satunya titik pasang di YardScene.
 *
 * Tidak menggambar apa pun sampai server menjawab enabled:true (saklar
 * DERMAGA_ENABLED di .env). Posisi dermaga diturunkan dari kotak pembatas
 * lapangan: sejajar sumbu X di sisi -Z, jadi tidak ada yang perlu diatur di
 * tata letak lapangan.
 *
 * Crane STS bergerak dari pesan TOS (MQTT discharge / load / shiftingVessel,
 * lewat liveBus → useStsLive); isi kapal mengikuti angkatan itu sampai data
 * database berikutnya menyusul.
 */
export function Dermaga() {
  const data = useDermaga((s) => s.data);
  const load = useDermaga((s) => s.load);
  const enabled = data?.enabled === true;
  const yard = useYardView();
  const queue = useStsLive((s) => s.queue);
  const gone = useStsLive((s) => s.gone);
  const added = useStsLive((s) => s.added);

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

  // Data baru dari database: buang angkatan langsung yang sudah tercermin di sana.
  useEffect(() => {
    if (data) useStsLive.getState().prune(data);
    // Skrip uji (?record): store dermaga dipasang oleh modul dermaga sendiri,
    // supaya kode lapangan (RecordHooks) tidak mengimpor modul ini.
    const w = window as unknown as { __rec?: Record<string, unknown> };
    if (w.__rec) Object.assign(w.__rec, { useStsLive, useDermaga });
  }, [data]);

  // Pesan kapal → antrean crane.
  useEffect(() => {
    if (!enabled) return;
    let n = 0;
    return onVesselMove((m) => {
      const d = useDermaga.getState().data;
      if (!d) return;
      const r = resolveSts(m, d, recallContainer);
      const st = useStsLive.getState();
      if (typeof r === 'string') {
        st.setNote(r);
        console.warn('[STS]', r);
        return;
      }
      const job: StsJob = { id: `${m.act}|${m.ctrNo}|${m.at}|${n++}`, crane: r.crane, vesselId: r.vessel.id, move: m, ctr: r.ctr, size: r.size, high: r.high };
      st.enqueue(job);
      st.setNote(null);
    });
  }, [enabled]);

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

  // Isi kapal = database + angkatan langsung yang sudah terjadi.
  const goneSet = useMemo(() => new Set(gone.length ? gone : NO_GONE), [gone]);
  const vessels = useMemo(
    () => (data ? data.vessels.map((v) => applyLive(v, goneSet, added[v.id] ?? [])) : []),
    [data, goneSet, added],
  );

  const cranes = useMemo(() => {
    if (!data || !q) return [];
    // Portal aset STS selebar 27 m: beri jarak antar crane 32 m.
    const pos = cranePositions(data.cranes, data.vessels, 32);
    return data.cranes.map((c, i) => ({ code: c.code, homeX: q.x(pos.get(c.code) ?? (c.from + c.to) / 2), index: i }));
  }, [data, q]);

  // Pekerjaan yang sedang diputar tiap crane, dengan titik ambil/letak di kapal
  // (posisi dihitung dari isi kapal SAAT pekerjaan dimulai).
  const jobs = useMemo(() => {
    const out = new Map<string, StsLiveJob | null>();
    if (!q) return out;
    for (const c of cranes) {
      const list = queue[c.code] ?? [];
      const j = list[0];
      const v = j ? vessels.find((x) => x.id === j.vesselId) : undefined;
      const ship = j && v && j.move.ship ? shipPoint(v, q, j.move.ship, j.size, j.high) : null;
      const shipFrom = j && v && j.move.shipFrom ? shipPoint(v, q, j.move.shipFrom, j.size, j.high) : null;
      if (j && (!ship || (j.move.act === 'shiftingVessel' && !shipFrom))) {
        // Bay di luar gambar kapal: lewati, jangan menahan antrean.
        queueMicrotask(() => {
          useStsLive.getState().setNote(`${j.move.act} ${j.ctr.no}: bay ${j.move.ship?.bay} is outside the drawn vessel`);
          useStsLive.getState().finish(c.code, j.id);
        });
        out.set(c.code, null);
        continue;
      }
      out.set(
        c.code,
        j && ship
          ? { id: j.id, act: j.move.act, ctr: j.ctr, ship, ...(shipFrom ? { shipFrom } : {}), speed: Math.max(1, list.length / 2) }
          : null,
      );
    }
    return out;
    // Titik dihitung sekali per pekerjaan: isi kapal yang berubah karena
    // angkatan itu sendiri tidak boleh memindah titik di tengah jalan.
  }, [cranes, queue, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const craneMeter = useMemo(
    () => new Map(data && q ? cranePositions(data.cranes, data.vessels, 32) : []),
    [data, q],
  );

  const x0 = q ? q.x(q.minM - QUAY_MARGIN) : 0;
  const x1 = q ? q.x(q.maxM + QUAY_MARGIN) : 0;
  useEffect(() => {
    useDermaga.getState().setQuayGeom(enabled && q ? { q, x0, x1 } : null);
  }, [enabled, q, x0, x1]);

  if (!enabled || !q || !data) return null;

  const live = useStsLive.getState();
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
        {vessels.map((v) => (
          <VesselView key={v.id} v={v} q={q} />
        ))}
      </Suspense>
      </AssetBoundary>
      {/* Aset GLB crane dimuat tersendiri: tidak menahan dermaga/lapangan. */}
      <AssetBoundary name="sts_crane.glb">
      <Suspense fallback={null}>
      {cranes.map((c) => (
        <StsCrane
          key={c.code}
          code={c.code}
          homeX={c.homeX}
          q={q}
          index={c.index}
          job={jobs.get(c.code) ?? null}
          onEvent={(id, e) => {
            const j = (useStsLive.getState().queue[c.code] ?? []).find((x) => x.id === id);
            if (!j) return;
            if (e === 'pick') live.picked(j);
            else live.dropped(j);
          }}
          onDone={(id) => useStsLive.getState().finish(c.code, id)}
        />
      ))}
      </Suspense>
      </AssetBoundary>
    </group>
  );
}
