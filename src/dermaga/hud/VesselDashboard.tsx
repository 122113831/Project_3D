'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useYard } from '@/store/useYard';
import { pairLabel, pairOf } from '../lib/hatch';
import { vesselCenter } from '../lib/searchIndex';
import type { Vessel } from '../lib/types';
import { Hatches } from './DermagaPanel';

const nf = (n: number) => n.toLocaleString('en-US');
const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

/** Lama waktu singkat: "3d 4h", "5h 12m", "18m". */
function span(ms: number) {
  const m = Math.round(Math.abs(ms) / 60000);
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${mm}m` : `${mm}m`;
}

/**
 * Dashboard kapal — popup saat kapal (atau papan namanya) diklik. Semua data
 * dari /api/dermaga: VESSEL_VOYAGE (master kapal & voyage), VESSEL_MASTER
 * (ukuran), ITEM (kontainer di kapal), ITEM_ACTIVE (progres bongkar/muat),
 * HATCH_MOVES (palka). Esc / ✕ / klik di luar menutup.
 */
export function VesselDashboard({ v, onClose }: { v: Vessel; onClose: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const m = v.master;

  const deck = v.onboard.filter((o) => o.tier >= 80);
  const hold = v.onboard.filter((o) => o.tier < 80);
  const berthed = v.berthedAt ? now - new Date(v.berthedAt).getTime() : null;
  const etd = v.etd ? new Date(v.etd).getTime() - now : null;

  const focus = () => {
    const c = vesselCenter(v.id);
    if (c) useYard.getState().flyTo(c.x, c.z, c.loa * 0.75);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        role="dialog"
        aria-label={`${v.name} vessel details`}
        className="hud-panel flex max-h-[88vh] w-[min(1080px,96vw)] flex-col overflow-hidden rounded-2xl"
      >
        {/* Kepala */}
        <header className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] px-6 py-4">
          <span className="rounded-lg bg-sky-400/15 px-2.5 py-1.5 font-mono text-[13px] font-bold text-sky-300">{v.berth || 'BERTH'}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[22px] font-bold tracking-tight text-slate-50">{v.name}</div>
            <div className="truncate text-[12px] text-slate-400">
              {v.id} · voy {v.voyIn || '—'} / {v.voyOut || '—'} · agent {v.agent ?? '—'}
              {m.flag && <> · flag {m.flag}</>}
              {m.service && <> · service {m.service}</>}
            </div>
          </div>
          {m.status && <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-300">{m.status}</span>}
          <button type="button" onClick={focus} className="rounded-lg border border-white/15 px-3 py-1.5 text-[12px] text-slate-200 hover:border-sky-300/60 hover:text-white">
            Focus on vessel
          </button>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-slate-100">
            ✕
          </button>
        </header>

        <div className="hud-scroll min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {/* Angka utama */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Kpi label="Discharge" value={`${nf(v.discharge.done)} / ${nf(v.discharge.planned)}`} pct={ratio(v.discharge)} tone="bg-sky-400" />
            <Kpi label="Load" value={`${nf(v.load.done)} / ${nf(v.load.planned)}`} pct={ratio(v.load)} tone="bg-emerald-400" />
            <Kpi label="On board" value={nf(v.onboard.length + v.onboardNoPos)} sub={`${nf(deck.length)} deck · ${nf(hold.length)} hold`} />
            <Kpi label="Alongside" value={berthed !== null && berthed > 0 ? span(berthed) : '—'} sub={`since ${fmt(v.berthedAt)}`} />
            <Kpi
              label={etd !== null && etd < 0 ? 'ETD passed' : 'ETD in'}
              value={etd !== null ? span(etd) : '—'}
              sub={fmt(v.etd)}
              warn={etd !== null && etd < 0}
            />
          </div>

          <div className="mt-5 grid gap-5 md:grid-cols-2">
            {/* Jadwal */}
            <Card title="Schedule">
              <Timeline
                now={now}
                rows={[
                  ['ETA', m.eta, null],
                  ['Arrival', null, m.arrival],
                  ['Berthing', m.estBerthing, v.berthedAt],
                  ['Start work', m.estStartWork, m.actStartWork],
                  ['End work', m.estEndWork, null],
                  ['ETD', v.etd, null],
                ]}
              />
              <div className="mt-3 text-[10px] uppercase tracking-wide text-slate-500">Closing</div>
              <dl className="mt-1 grid grid-cols-2 gap-x-4 text-[12px]">
                <Row k="Open stack" v={fmt(m.openStack)} />
                <Row k="Cargo" v={fmt(m.closingCargo)} />
                <Row k="Document" v={fmt(m.closingDoc)} />
                <Row k="Reefer" v={fmt(m.closingReefer)} />
                <Row k="Empty" v={fmt(m.closingEmpty)} />
              </dl>
            </Card>

            {/* Rute & kapal */}
            <Card title="Voyage & vessel">
              <div className="flex items-center gap-2 text-[13px]">
                <Port code={m.originPort} label="Origin" />
                <Arrow />
                <Port code={m.lastPort} label="Last" />
                <Arrow />
                <Port code="This port" label="Here" here />
                <Arrow />
                <Port code={m.nextPort} label="Next" />
                <Arrow />
                <Port code={m.destPort} label="Dest" />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 text-[12px]">
                <Row k="Liner" v={m.liner ?? '—'} />
                <Row k="Type" v={[m.shipType, m.feederDirect, m.oceanInter].filter(Boolean).join(' · ') || '—'} />
                <Row k="LOA" v={`${v.loa.toFixed(1)} m`} />
                <Row k="Beam" v={`${v.beam.toFixed(1)} m${v.beamEstimated ? ' (est.)' : ''}`} />
                <Row k="Draft" v={v.draft !== null ? `${v.draft.toFixed(1)} m` : '—'} />
                <Row k="Bays" v={String(v.bays.length || '—')} />
                <Row k="Berth" v={`${v.berth} · ${nf(v.from)}–${nf(v.to)} m`} />
                <Row k="Side alongside" v={v.side === 'S' ? 'Starboard' : 'Port'} />
              </dl>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Booking label="Export booking" booked={m.exportBooking} counted={m.exportCounter} />
                <Booking label="Import booking" booked={m.importBooking} counted={m.importCounter} />
              </div>
            </Card>

            {/* Muatan per palka */}
            <Card title="Cargo on board by hatch">
              <BayChart v={v} />
            </Card>

            {/* Palka */}
            <Card title="Hatches">
              <Hatches v={v} />
            </Card>
          </div>
          <p className="mt-4 text-[11px] text-slate-500">
            Sources: VESSEL_VOYAGE (vessel & voyage master), VESSEL_MASTER (dimensions), ITEM (containers on board: 56 loaded,
            01 on vessel — discharge or stay), ITEM_ACTIVE (discharge/load progress), HATCH_MOVES (hatch open/close).
          </p>
        </div>
      </section>
    </div>,
    document.body,
  );
}

const ratio = (x: { done: number; planned: number }) => (x.planned > 0 ? Math.round((x.done / x.planned) * 100) : 0);

function Kpi({ label, value, sub, pct, tone, warn }: { label: string; value: string; sub?: string; pct?: number; tone?: string; warn?: boolean }) {
  return (
    <div className="rounded-xl bg-white/[0.04] px-3.5 py-3">
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-0.5 font-mono text-[20px] font-semibold ${warn ? 'text-amber-300' : 'text-slate-50'}`}>{value}</div>
      {pct !== undefined && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.08]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${label} ${pct}%`}>
          <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {sub && <div className="mt-1 truncate text-[11px] text-slate-400">{sub}</div>}
      {pct !== undefined && !sub && <div className="mt-1 text-[11px] text-slate-400">{pct}% done</div>}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
      <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-slate-300">{title}</h3>
      {children}
    </section>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-white/[0.05] py-1">
      <dt className="text-slate-400">{k}</dt>
      <dd className="truncate text-right font-mono text-slate-100">{v}</dd>
    </div>
  );
}

/** Jadwal: estimasi vs aktual; titik hijau = sudah lewat, abu = belum. */
function Timeline({ rows, now }: { rows: [string, string | null, string | null][]; now: number }) {
  return (
    <ol className="space-y-1.5">
      {rows.map(([label, est, act]) => {
        const t = act ?? est;
        const past = t ? new Date(t).getTime() <= now : false;
        const late = est && act ? new Date(act).getTime() - new Date(est).getTime() : null;
        return (
          <li key={label} className="flex items-center gap-2.5 text-[12px]">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${t ? (past ? 'bg-emerald-400' : 'bg-slate-500') : 'bg-slate-700'}`} aria-hidden />
            <span className="w-20 shrink-0 text-slate-300">{label}</span>
            <span className="min-w-0 flex-1 font-mono text-slate-100">{fmt(t)}</span>
            <span className="shrink-0 text-[11px] text-slate-500">
              {act && est ? (Math.abs(late!) < 60000 ? 'on time' : `${late! > 0 ? '+' : '−'}${span(late!)} vs est.`) : act ? 'actual' : est ? 'estimated' : ''}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Port({ code, label, here = false }: { code: string | null; label: string; here?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col items-center">
      <span className={`rounded-md px-1.5 py-0.5 font-mono text-[12px] font-semibold ${here ? 'bg-sky-400/20 text-sky-200' : 'bg-white/[0.06] text-slate-100'}`}>{code ?? '—'}</span>
      <span className="mt-0.5 text-[10px] text-slate-500">{label}</span>
    </div>
  );
}

const Arrow = () => <span className="text-slate-600" aria-hidden>→</span>;

function Booking({ label, booked, counted }: { label: string; booked: number | null; counted: number | null }) {
  const pct = booked && counted !== null ? Math.min(100, Math.round((counted / booked) * 100)) : null;
  return (
    <div className="rounded-lg bg-white/[0.04] px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="font-mono text-[14px] text-slate-100">
        {counted !== null ? nf(counted) : '—'} <span className="text-slate-500">/ {booked !== null ? nf(booked) : '—'}</span>
      </div>
      {pct !== null && (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.08]">
          <div className="h-full rounded-full bg-sky-400" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

/** Kontainer di kapal per palka: dek / palka × bongkar (DISC) / muat (LOAD). */
function BayChart({ v }: { v: Vessel }) {
  const pairs = new Map<number, { dd: number; dl: number; hd: number; hl: number; st: number }>();
  for (const o of v.onboard) {
    const k = pairOf(o.bay);
    const c = pairs.get(k) ?? { dd: 0, dl: 0, hd: 0, hl: 0, st: 0 };
    if (o.move === 'STAY') c.st++;
    else if (o.tier >= 80) {
      if (o.move === 'DISC') c.dd++;
      else c.dl++;
    } else if (o.move === 'DISC') c.hd++;
    else c.hl++;
    pairs.set(k, c);
  }
  const list = [...pairs.entries()].sort((a, b) => a[0] - b[0]);
  const max = Math.max(1, ...list.map(([, c]) => c.dd + c.dl + c.hd + c.hl + c.st));
  if (!list.length) return <div className="text-[12px] text-slate-400">No containers with a bay position on board.</div>;
  return (
    <div>
      <ul className="space-y-1.5">
        {list.map(([k, c]) => {
          const total = c.dd + c.dl + c.hd + c.hl + c.st;
          const seg = (n: number, cls: string, title: string) =>
            n > 0 ? <span className={`h-full ${cls}`} style={{ width: `${(n / max) * 100}%` }} title={`${title}: ${n}`} /> : null;
          return (
            <li key={k} className="flex items-center gap-2 text-[12px]">
              <span className="w-8 shrink-0 font-mono font-semibold text-slate-100">{pairLabel(k)}</span>
              <span className="flex h-3 min-w-0 flex-1 overflow-hidden rounded bg-white/[0.05]">
                {seg(c.dd, 'bg-sky-400', 'Deck · discharge')}
                {seg(c.dl, 'bg-emerald-400', 'Deck · load')}
                {seg(c.hd, 'bg-sky-400/45', 'Hold · discharge')}
                {seg(c.hl, 'bg-emerald-400/45', 'Hold · load')}
                {seg(c.st, 'bg-slate-400', 'Stay on board')}
              </span>
              <span className="w-8 shrink-0 text-right font-mono text-slate-300">{total}</span>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-400">
        <Legend cls="bg-sky-400" label="Deck · discharge (01)" />
        <Legend cls="bg-emerald-400" label="Deck · load (56)" />
        <Legend cls="bg-sky-400/45" label="Hold · discharge" />
        <Legend cls="bg-emerald-400/45" label="Hold · load" />
        <Legend cls="bg-slate-400" label="Stay on board (01)" />
      </div>
      {v.onboardNoPos > 0 && <div className="mt-1 text-[11px] text-amber-300">{v.onboardNoPos} on board without a bay position (not charted).</div>}
    </div>
  );
}

const Legend = ({ cls, label }: { cls: string; label: string }) => (
  <span className="flex items-center gap-1.5">
    <span className={`h-2 w-3 rounded-sm ${cls}`} aria-hidden />
    {label}
  </span>
);
