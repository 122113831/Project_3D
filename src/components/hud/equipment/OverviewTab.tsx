'use client';

import type { EquipmentWork } from '@/lib/equipmentWork';
import { nf } from '../ui';
import { Bar, Empty, Num, SectionTitle, activityLabel, fmt } from './parts';

/** Ringkasan: rencana vs selesai, gerakan per aktivitas, gerakan terakhir. */
export function OverviewTab({ work, onShowPlan }: { work: EquipmentWork; onShowPlan: (filter: 'left' | 'done') => void }) {
  const plan = work.plan;
  const maxAct = Math.max(1, ...work.activity.map((a) => a.total));
  return (
    <>
      {plan && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Num label="Plan" value={plan.total} />
            <button type="button" onClick={() => onShowPlan('done')} className="text-left focus-visible:outline-2 focus-visible:outline-amber-300 rounded-[11px]" title="Show completed plan items">
              <Num label="Done" value={plan.done} tone="text-emerald-300" />
            </button>
            <button type="button" onClick={() => onShowPlan('left')} className="text-left focus-visible:outline-2 focus-visible:outline-amber-300 rounded-[11px]" title="Show remaining plan items">
              <Num label="Remaining" value={plan.remaining} tone={plan.remaining ? 'text-amber-300' : undefined} />
            </button>
          </div>
          <div className="mt-2.5">
            <Bar value={plan.done} total={plan.total} label="Plan progress" />
            <div className="mt-1 flex justify-between text-[11px] text-slate-500">
              <span>{plan.total ? `${Math.round((plan.done / plan.total) * 100)}% done` : 'No active plan'}</span>
              <span>CORE_ASSIGNED_PLAN_CTR</span>
            </div>
          </div>
        </>
      )}

      {work.moves && (
        <>
          <SectionTitle>Recorded moves · PRODUCTION_OPERATOR_NEW</SectionTitle>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            <Num label="Today" value={work.moves.today} small tone={work.moves.today ? 'text-emerald-300' : undefined} />
            <Num label="Last 7 days" value={work.moves.week} small />
            <Num label="All time" value={work.moves.total} small />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {work.lastActivity ? `Last move ${fmt(work.lastActivity)}` : 'No moves recorded for this code.'}
          </div>
        </>
      )}

      <SectionTitle>Moves by activity</SectionTitle>
      {work.activity.length === 0 ? (
        <Empty>No moves recorded.</Empty>
      ) : (
        <table className="mt-1 w-full text-[12px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-[0.06em] text-slate-500">
              <th className="py-1 text-left font-semibold">Activity</th>
              <th className="py-1 text-right font-semibold">Today</th>
              <th className="py-1 text-right font-semibold">7 days</th>
              <th className="py-1 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {work.activity.map((a) => (
              <tr key={a.activity} className="border-t border-white/[0.06]" title={a.last ? `Last ${a.activity}: ${fmt(a.last)}` : undefined}>
                <td className="py-1.5 pr-2">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-[11px] text-slate-300">{a.activity}</span>
                    <span className="text-slate-500">{activityLabel(a.activity) !== a.activity ? activityLabel(a.activity) : ''}</span>
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                    <div className="h-full rounded-full bg-sky-400/70" style={{ width: `${(a.total / maxAct) * 100}%` }} />
                  </div>
                </td>
                <td className="py-1.5 text-right font-mono tabular-nums text-slate-300">{nf(a.today)}</td>
                <td className="py-1.5 text-right font-mono tabular-nums text-slate-300">{nf(a.week)}</td>
                <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">{nf(a.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
