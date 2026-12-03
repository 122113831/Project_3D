'use client';

import type { EquipmentQueueItem } from '@/lib/equipmentWork';
import { Bar, Empty } from './parts';

const KIND: Record<string, string> = { D: 'Discharge', L: 'Load', H: 'Hatch' };
const DECK: Record<string, string> = { O: 'on deck', U: 'under deck' };

/** Antrian kerja crane per bay (CORE_ASSIGNED_EQ_WQ), urut WORK_SEQ. */
export function QueueTab({ queue }: { queue: EquipmentQueueItem[] }) {
  if (queue.length === 0) return <Empty>No active work queue in CORE_ASSIGNED_EQ_WQ.</Empty>;
  const vessels = [...new Set(queue.map((q) => q.vesId))];
  return (
    <>
      {vessels.map((v) => (
        <div key={v} className="mt-1 first:mt-0">
          <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500">{v}</div>
          <ul className="mt-1 space-y-2">
            {queue
              .filter((q) => q.vesId === v)
              .map((q, k) => (
                <li key={k} className="rounded-lg bg-white/[0.04] px-2.5 py-2">
                  <div className="flex items-center gap-2 text-[12px]">
                    <span className="font-mono text-[10.5px] text-slate-500">#{q.seq ?? '—'}</span>
                    <span className="font-mono font-semibold text-slate-100">Bay {q.bays || '—'}</span>
                    <span className="text-slate-400">
                      {KIND[q.kind ?? ''] ?? q.kind ?? '—'}
                      {q.deck && ` · ${DECK[q.deck] ?? q.deck}`}
                    </span>
                    <span className="ml-auto font-mono text-[11px] tabular-nums text-slate-300">
                      {q.done}/{q.count}
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <Bar value={q.done} total={q.count} tone={q.left ? 'bg-amber-400' : 'bg-emerald-400'} label={`Bay ${q.bays} progress`} />
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">{q.left ? `${q.left} left` : 'complete'}</div>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </>
  );
}
