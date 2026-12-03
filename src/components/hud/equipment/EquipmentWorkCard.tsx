'use client';

import { useEffect, useRef, useState } from 'react';
import type { EquipmentWork } from '@/lib/equipmentWork';
import { useEquipmentWork } from './useEquipmentWork';
import { useEquipmentPanel } from '@/store/useEquipmentPanel';
import { flyToBlock, hasBlock } from './actions';
import { MovesTab } from './MovesTab';
import { OverviewTab } from './OverviewTab';
import { PlanTab, type PlanFilter } from './PlanTab';
import { QueueTab } from './QueueTab';

type Tab = 'overview' | 'plan' | 'queue' | 'moves';

/** Jenis alat dari awalan kodenya (untuk alat yang dibuka dari kartu lain). */
export function equipmentType(code: string): string {
  const p = code.replace(/\d+$/, '');
  return (
    { QC: 'Quay crane', CC: 'Quay crane', HMC: 'Harbour mobile crane', RTG: 'RTG', ARTG: 'RTG', RS: 'Reach stacker', TT: 'Yard equipment', HT: 'Head truck', ITV: 'ITV' } as Record<string, string>
  )[p] ?? 'Equipment';
}

/**
 * Popup detail satu alat: status, penugasan (kapal, blok, pasangan), lalu tab
 * Ringkasan / Rencana / Antrian (crane) / Gerakan. Dipakai papan nama alat di
 * lapangan dan klik crane STS di dermaga, supaya semua alat sama.
 * Data: /api/yard/equipment (src/lib/equipmentWork.ts).
 */
export function EquipmentWorkCard({ code, type, onClose: close }: { code: string; type: string | null; onClose: () => void }) {
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<Tab>('overview');
  const [filter, setFilter] = useState<PlanFilter>('all');

  // Alat lain dibuka: kembali ke tab ringkasan.
  const [shownCode, setShownCode] = useState(code);
  if (shownCode !== code) {
    setShownCode(code);
    setTab('overview');
    setFilter('all');
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const { current, loading, work } = useEquipmentWork(code, version);
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    ...(work?.plan ? [{ id: 'plan' as const, label: 'Plan', count: work.plan.total }] : []),
    ...(work?.queue.length ? [{ id: 'queue' as const, label: 'Queue', count: work.queue.length }] : []),
    { id: 'moves', label: 'Moves' },
  ];
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    setTab(next.id);
    tabRefs.current[next.id]?.focus();
  };
  const openOther = (other: string) => {
    close();
    useEquipmentPanel.getState().open(other, equipmentType(other));
  };

  return (
    <section className="hud-glass pointer-events-auto flex max-h-[min(620px,74vh)] w-[360px] min-h-0 flex-col" role="dialog" aria-label={`${code} plan and work done`}>
      <header className="flex items-center gap-2.5 px-3.5 pb-2 pt-3">
        <span className="flex h-9 shrink-0 items-center justify-center rounded-[11px] bg-amber-400/15 px-2.5 font-mono text-[13px] font-bold text-amber-300">{code}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold tracking-tight text-slate-50">{type ?? equipmentType(code)}</span>
            {work && <StatusChip work={work} />}
          </div>
          <div className="truncate text-[11px] text-slate-400">Plan, assignment and recorded moves</div>
        </div>
        <button
          type="button"
          onClick={() => setVersion((v) => v + 1)}
          aria-label="Refresh"
          title="Refresh"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-slate-100"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={loading && current ? 'animate-spin' : ''} aria-hidden>
            <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>
        <button type="button" onClick={close} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-slate-100">
          ✕
        </button>
      </header>

      {work?.assignment && <Assignment work={work} onOpenOther={openOther} />}

      <div role="tablist" aria-label={`${code} details`} className="mx-3.5 mt-1 flex gap-1 border-b border-white/[0.07]">
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => onTabKey(e, i)}
            className={`-mb-px border-b-2 px-2 py-1.5 text-[12px] font-medium ${tab === t.id ? 'border-amber-300 text-slate-50' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
          >
            {t.label}
            {t.count !== undefined && <span className="ml-1 font-mono text-[10.5px] text-slate-500">{t.count}</span>}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="hud-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pb-3.5 pt-2.5">
        {!current && (
          <div className="space-y-2" aria-busy="true" aria-label="Loading">
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-[11px] bg-white/[0.05]" />
              ))}
            </div>
            <div className="h-24 animate-pulse rounded-lg bg-white/[0.04]" />
          </div>
        )}
        {current?.error && <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">{current.error}</div>}
        {work && tab === 'overview' && (
          <OverviewTab
            work={work}
            onShowPlan={(f) => {
              setFilter(f);
              setTab('plan');
            }}
          />
        )}
        {work?.plan && tab === 'plan' && <PlanTab code={code} items={work.plan.items} filter={filter} onFilter={setFilter} />}
        {work && tab === 'queue' && <QueueTab queue={work.queue} />}
        {tab === 'moves' && <MovesTab code={code} version={version} />}
        {work && !work.plan && tab === 'overview' && (
          <div className="mt-3 text-[11px] text-slate-500">This site has no work-plan table; only recorded moves are shown.</div>
        )}
      </div>
    </section>
  );
}

export function StatusChip({ work }: { work: EquipmentWork }) {
  const [label, tone] = work.moves?.today
    ? ['Working today', 'bg-emerald-400/15 text-emerald-300']
    : work.plan?.remaining
      ? ['Planned work', 'bg-amber-400/15 text-amber-300']
      : ['Idle', 'bg-white/[0.07] text-slate-400'];
  return <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${tone}`}>{label}</span>;
}

/** Penugasan dari tabel: kapal (CORE_ASSIGNED_EQ), blok (CORE_ASSIGNED_RTG_AREA), pasangan (CORE_ASSIGNED_CC_HT). */
function Assignment({ work, onOpenOther }: { work: EquipmentWork; onOpenOther: (code: string) => void }) {
  const a = work.assignment!;
  if (!a.vessels.length && !a.areas.length && !a.partners.length)
    return <div className="mx-3.5 mb-1 text-[11px] text-slate-500">No assignment in CORE_ASSIGNED_EQ / _RTG_AREA / _CC_HT.</div>;
  const chip = 'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px]';
  return (
    <div className="mx-3.5 mb-1 flex flex-wrap items-center gap-1">
      {a.vessels.map((v) => (
        <span
          key={v.vesId}
          className={`${chip} border-sky-300/25 bg-sky-400/[0.08] text-sky-100`}
          title={`Assigned to ${v.name ?? v.vesId} (${v.vesId})${v.atBerth ? ' · at berth' : ''} — CORE_ASSIGNED_EQ`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${v.atBerth ? 'bg-emerald-400' : 'bg-slate-500'}`} aria-label={v.atBerth ? 'at berth' : 'not at berth'} />
          {v.name ?? v.vesId}
          {v.name && <span className="font-mono text-[10px] text-sky-300/70">{v.vesId}</span>}
        </span>
      ))}
      {a.areas.map((ar) => {
        const can = hasBlock(ar.block);
        return (
          <button
            key={`${ar.block}-${ar.from}`}
            type="button"
            disabled={!can}
            onClick={() => flyToBlock(ar.block)}
            className={`${chip} border-amber-300/25 bg-amber-400/[0.08] text-amber-100 enabled:hover:border-amber-300/60 disabled:opacity-60`}
            title={`Work area block ${ar.block}, slot ${ar.from ?? '?'}–${ar.to ?? '?'} — CORE_ASSIGNED_RTG_AREA${can ? ' (click to fly there)' : ''}`}
          >
            Block {ar.block}
            <span className="font-mono text-[10px] text-amber-300/70">
              {ar.from}–{ar.to}
            </span>
          </button>
        );
      })}
      {a.partners.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onOpenOther(p)}
          className={`${chip} border-white/15 bg-white/[0.04] font-mono text-slate-200 hover:border-white/40`}
          title={`Paired with ${p} (CORE_ASSIGNED_CC_HT) — open its details`}
        >
          ↔ {p}
        </button>
      ))}
    </div>
  );
}
