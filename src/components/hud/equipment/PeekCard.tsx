'use client';

import { useEffect } from 'react';
import { useEquipmentPanel } from '@/store/useEquipmentPanel';
import { EquipmentStatusLine } from '../EquipmentStatusBadge';
import { nf } from '../ui';
import { StatusChip, equipmentType } from './EquipmentWorkCard';
import { Bar, fmt } from './parts';
import { useEquipmentWork } from './useEquipmentWork';

/**
 * Kartu ringkas satu alat, muncul di samping alat yang diklik: status,
 * rencana/selesai/sisa, gerakan, dan penugasannya. "Details" membuka panel
 * lengkap di kolom kiri (EquipmentWorkCard) dengan data yang sama (cache).
 */
export function PeekCard({ code, type }: { code: string; type: string }) {
  const { work, error } = useEquipmentWork(code);
  const closePeek = useEquipmentPanel((s) => s.closePeek);
  const open = useEquipmentPanel((s) => s.open);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePeek();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closePeek]);

  const plan = work?.plan;
  const a = work?.assignment;
  const where = [
    ...(a?.vessels.filter((v) => v.atBerth).map((v) => v.name ?? v.vesId) ?? []),
    ...(a?.areas.map((x) => `Block ${x.block}`) ?? []),
  ];

  return (
    <div className="hud-glass w-[264px] select-none p-3 text-left" role="dialog" aria-label={`${code} summary`}>
      <div className="flex items-center gap-2">
        <span className="rounded-[9px] bg-amber-400/15 px-2 py-1 font-mono text-[12px] font-bold text-amber-300">{code}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-slate-50">{type || equipmentType(code)}</div>
          {work && <StatusChip work={work} />}
        </div>
        <button
          type="button"
          onClick={closePeek}
          aria-label="Close"
          className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-white/10 hover:text-slate-100"
        >
          ✕
        </button>
      </div>
      {/* Login / standby / logout dari pesan TOS (MQTT). */}
      <EquipmentStatusLine code={code} />

      {!work && !error && (
        <div className="mt-2.5 space-y-2" aria-busy="true" aria-label="Loading">
          <div className="h-10 animate-pulse rounded-lg bg-white/[0.05]" />
          <div className="h-4 animate-pulse rounded bg-white/[0.04]" />
        </div>
      )}
      {error && <div className="mt-2 rounded-md bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300">{error}</div>}

      {work && (
        <>
          {plan && (
            <div className="mt-2.5">
              <div className="grid grid-cols-3 gap-1.5 text-center">
                {[
                  ['Plan', plan.total, 'text-slate-50'],
                  ['Done', plan.done, 'text-emerald-300'],
                  ['Left', plan.remaining, plan.remaining ? 'text-amber-300' : 'text-slate-50'],
                ].map(([k, n, tone]) => (
                  <div key={k as string} className="rounded-lg bg-white/[0.05] py-1.5">
                    <div className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-slate-500">{k}</div>
                    <div className={`font-mono text-[16px] font-semibold tabular-nums ${tone}`}>{nf(n as number)}</div>
                  </div>
                ))}
              </div>
              <div className="mt-1.5">
                <Bar value={plan.done} total={plan.total} label="Plan progress" />
              </div>
            </div>
          )}
          {work.moves && (
            <div className="mt-2 text-[11px] text-slate-400">
              <span className="font-mono text-slate-200">{nf(work.moves.today)}</span> moves today ·{' '}
              <span className="font-mono text-slate-200">{nf(work.moves.total)}</span> total
              <div className="text-slate-500">{work.lastActivity ? `Last move ${fmt(work.lastActivity)}` : 'No moves recorded'}</div>
            </div>
          )}
          {a && (
            <div className="mt-2 text-[11px]">
              {where.length ? (
                <div className="flex flex-wrap gap-1">
                  {where.map((w) => (
                    <span key={w} className="rounded-md border border-sky-300/25 bg-sky-400/[0.08] px-1.5 py-0.5 text-sky-100">
                      {w}
                    </span>
                  ))}
                  {a.partners.length > 0 && <span className="px-0.5 py-0.5 font-mono text-slate-400">↔ {a.partners.join(', ')}</span>}
                </div>
              ) : (
                <span className="text-slate-500">No active assignment</span>
              )}
            </div>
          )}
        </>
      )}

      <button
        type="button"
        onClick={() => open(code, type)}
        className="mt-2.5 flex w-full items-center justify-center gap-1 rounded-lg bg-amber-400/15 py-1.5 text-[12px] font-semibold text-amber-200 hover:bg-amber-400/25 focus-visible:outline-2 focus-visible:outline-amber-300"
      >
        Details
        <span aria-hidden>→</span>
      </button>
    </div>
  );
}
