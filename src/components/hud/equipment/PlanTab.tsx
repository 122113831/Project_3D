'use client';

import { useMemo, useState } from 'react';
import type { EquipmentPlanItem } from '@/lib/equipmentWork';
import { locateContainer } from './actions';
import { Empty, PlanCode, fmt } from './parts';

export type PlanFilter = 'all' | 'left' | 'done';

/**
 * Daftar rencana: saring (semua / sisa / selesai), cari nomor, dikelompokkan
 * per kapal. Klik baris = kamera terbang ke kontainernya (lapangan atau kapal).
 */
export function PlanTab({ code, items, filter, onFilter }: { code: string; items: EquipmentPlanItem[]; filter: PlanFilter; onFilter: (f: PlanFilter) => void }) {
  const [q, setQ] = useState('');
  const [missing, setMissing] = useState<string | null>(null);
  const counts = { all: items.length, left: items.filter((i) => !i.doneAt).length, done: items.filter((i) => i.doneAt).length };

  const groups = useMemo(() => {
    const needle = q.trim().toUpperCase();
    const shown = items.filter(
      (i) =>
        (filter === 'all' || (filter === 'done') === !!i.doneAt) &&
        (!needle || i.ctrNo.includes(needle) || (i.vesId ?? '').includes(needle) || (i.yardPos ?? '').includes(needle)),
    );
    const map = new Map<string, EquipmentPlanItem[]>();
    for (const i of shown) map.set(i.vesId ?? '—', [...(map.get(i.vesId ?? '—') ?? []), i]);
    return [...map];
  }, [items, filter, q]);

  if (items.length === 0) return <Empty>No active plan for {code} in CORE_ASSIGNED_PLAN_CTR (CC_CODE, RTG_CODE or TRK_CODE).</Empty>;

  return (
    <>
      <div className="flex items-center gap-2">
        <div role="radiogroup" aria-label="Filter plan" className="flex rounded-lg bg-white/[0.05] p-0.5 text-[11px]">
          {(['all', 'left', 'done'] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={filter === f}
              onClick={() => onFilter(f)}
              className={`rounded-md px-2 py-1 font-medium ${filter === f ? 'bg-white/[0.12] text-slate-50' : 'text-slate-400 hover:text-slate-200'}`}
            >
              {f === 'all' ? 'All' : f === 'left' ? 'Remaining' : 'Done'}
              <span className="ml-1 font-mono text-slate-500">{counts[f]}</span>
            </button>
          ))}
        </div>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Container, vessel…"
          aria-label="Search plan"
          className="h-7 min-w-0 flex-1 rounded-md border border-white/[0.08] bg-white/[0.05] px-2 text-[12px] uppercase text-slate-100 placeholder:normal-case placeholder:text-slate-500 focus:border-amber-300/60 focus:outline-none"
        />
      </div>
      {missing && <div className="mt-1.5 rounded-md bg-amber-400/10 px-2 py-1 text-[11px] text-amber-200">{missing} is not shown in the 3D view (not in the yard or on a berthed vessel).</div>}

      {groups.length === 0 ? (
        <Empty>No plan items match.</Empty>
      ) : (
        groups.map(([ves, list]) => (
          <div key={ves} className="mt-2">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500">
              <span>{ves}</span>
              <span className="font-mono normal-case">
                {list.filter((i) => i.doneAt).length}/{list.length} done
              </span>
            </div>
            <ul className="mt-0.5 divide-y divide-white/[0.06]">
              {list.map((i, k) => (
                <li key={`${i.ctrNo}-${k}`}>
                  <button
                    type="button"
                    onClick={() => setMissing(locateContainer(i.ctrNo) ? null : i.ctrNo)}
                    title={`Show ${i.ctrNo} in 3D`}
                    className="group flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left text-[12px] hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-amber-300"
                  >
                    <span className={`h-2 w-2 shrink-0 rounded-full ${i.doneAt ? 'bg-emerald-400' : 'bg-amber-400'}`} aria-label={i.doneAt ? 'done' : 'planned'} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-slate-100 group-hover:text-amber-200">{i.ctrNo}</span>
                        {i.size && <span className="text-[10.5px] text-slate-500">{i.size}′</span>}
                        {i.move && <span className="text-[10.5px] text-slate-500">{i.move}</span>}
                      </span>
                      <span className="block truncate text-[11px] text-slate-500">
                        {[i.vesselPos && `bay ${i.vesselPos}`, i.yardPos && `yard ${i.yardPos}`].filter(Boolean).join(' · ') || '—'}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5 text-[11px] text-slate-400">
                      <span>{i.doneAt ? fmt(i.doneAt) : 'planned'}</span>
                      <PlanCode code={i.planCode} label={i.planLabel} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </>
  );
}
