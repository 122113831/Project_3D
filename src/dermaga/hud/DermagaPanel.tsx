'use client';

import { useEffect } from 'react';
import type { Vessel } from '../lib/types';
import { useDermaga } from '../store/useDermaga';
import { hatchPlan, pairLabel } from '../lib/hatch';
import { deckPairs, shipFit } from '../lib/shipFit';
import { VesselDashboard } from './VesselDashboard';

const fmt = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/**
 * Panel dermaga: info kapal (klik kapal / papan namanya) atau rencana vs
 * realisasi crane STS (klik crane). Terpasang di kolom kiri HUD; tidak
 * merender apa pun bila tidak ada yang dipilih.
 */
export function DermagaPanel() {
  const picked = useDermaga((s) => s.picked);
  const data = useDermaga((s) => s.data);
  const pick = useDermaga((s) => s.pick);

  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') pick(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked, pick]);

  if (!data?.enabled) return null;
  if (!picked) return <HatchToast />;
  if (picked.kind === 'vessel') {
    const v = data.vessels.find((x) => x.id === picked.id);
    // Klik kapal = dashboard kapal (popup), bukan kartu kecil.
    return v ? <VesselDashboard v={v} onClose={() => pick(null)} /> : null;
  }
  // Klik crane membuka kartu ringkas alat di sampingnya (EquipmentPeek), bukan panel ini.
  return null;
}

/**
 * Palka kapal: yang terbuka (crane sedang kerja di palka / dibuka manual),
 * yang tertahan karena dek masih berisi, dan pesan terakhir dari klik.
 */
const NO_PAIRS: number[] = [];

export function Hatches({ v }: { v: Vessel }) {
  const manual = useDermaga((s) => s.manualHatch[v.id] ?? NO_PAIRS);
  const notice = useDermaga((s) => (s.notice?.vesselId === v.id ? s.notice.text : null));
  const toggle = useDermaga((s) => s.toggleHatch);
  const cells = shipFit(v.loa, v.beam, v.draft, deckPairs(v.onboard)).cells.length;
  const plan = hatchPlan(v, cells, manual);
  const src = (h: { record: { crane: string | null; at: string | null; place: 'L' | 'S' | null } | null }) =>
    h.record
      ? ['HATCH_MOVES', h.record.crane, fmt(h.record.at), h.record.place === 'S' ? 'cover on ship' : h.record.place === 'L' ? 'cover on quay' : null]
          .filter(Boolean)
          .join(' · ')
      : '';
  return (
    <div className="mt-3">
      {plan.open.length === 0 && plan.blocked.length === 0 && (
        <div className="mt-1 text-[12px] text-slate-400">All hatches closed.</div>
      )}
      <ul className="mt-1 space-y-1">
        {plan.open.map((h) => (
          <li key={h.pair} className="flex items-center gap-2 text-[12px]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" aria-hidden />
            <span className="font-mono font-semibold text-slate-100">{pairLabel(h.pair)}</span>
            <span className="min-w-0 flex-1 truncate text-slate-400">
              open · {h.record ? src(h) : 'opened by click'}
            </span>
            {h.manual && !h.record && (
              <button
                type="button"
                onClick={() => toggle(v.id, h.pair)}
                className="rounded-md border border-white/15 px-1.5 py-0.5 text-[11px] text-slate-200 hover:border-sky-300/60 hover:text-white"
              >
                Close
              </button>
            )}
          </li>
        ))}
        {plan.blocked.map((h) => (
          <li key={h.pair} className="flex items-center gap-2 text-[12px]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" aria-hidden />
            <span className="font-mono font-semibold text-slate-100">{pairLabel(h.pair)}</span>
            <span className="min-w-0 flex-1 text-slate-400">
              closed · {h.deckCount} on deck to discharge first{h.record ? ` (recorded OPEN: ${src(h)})` : ''}
            </span>
          </li>
        ))}
      </ul>
      {notice && <div className="mt-1.5 rounded-md bg-amber-400/10 px-2 py-1 text-[11px] text-amber-200">{notice}</div>}
      <div className="mt-1 text-[11px] text-slate-500">Click a hatch cover on the ship to open or close it.</div>
    </div>
  );
}

/**
 * Pesan hasil klik palka (mis. "dek masih berisi") saat dashboard kapal
 * tidak terbuka: notifikasi kecil di atas tengah, hilang sendiri.
 */
function HatchToast() {
  const notice = useDermaga((s) => s.notice);
  const setNotice = useDermaga((s) => s.setNotice);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(id);
  }, [notice, setNotice]);
  if (!notice) return null;
  return (
    <div role="status" className="pointer-events-auto fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-lg border border-amber-300/30 bg-slate-950/90 px-3 py-2 text-[12px] text-amber-100 shadow-lg">
      {notice.text}
    </div>
  );
}
