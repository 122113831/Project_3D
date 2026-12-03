'use client';

import { useEffect, useState } from 'react';
import type { EquipmentMove } from '@/lib/equipmentWork';
import { locateContainer } from './actions';
import { Empty, activityLabel, fmt } from './parts';

/**
 * 30 gerakan terakhir alat (PRODUCTION_OPERATOR_NEW). Dimuat saat tab ini
 * dibuka saja — memindai tabel besar sekali lagi. Klik nomor = terbang ke sana.
 */
export function MovesTab({ code, version }: { code: string; version: number }) {
  const [state, setState] = useState<{ key: string; moves?: EquipmentMove[]; error?: string } | null>(null);
  const key = `${code}:${version}`;
  useEffect(() => {
    let alive = true;
    fetch(`/api/yard/equipment?code=${encodeURIComponent(code)}&part=moves`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!alive) return;
        setState(r.ok ? { key, moves: j as EquipmentMove[] } : { key, error: j?.error || `Failed (HTTP ${r.status}).` });
      })
      .catch((e) => alive && setState({ key, error: String(e) }));
    return () => {
      alive = false;
    };
  }, [code, key]);

  const cur = state?.key === key ? state : null;
  if (!cur)
    return (
      <div className="space-y-1.5" aria-busy="true" aria-label="Loading moves">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-9 animate-pulse rounded-md bg-white/[0.05]" />
        ))}
      </div>
    );
  if (cur.error) return <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">{cur.error}</div>;
  if (!cur.moves?.length) return <Empty>No moves recorded for {code}.</Empty>;

  return (
    <ol className="relative ml-1 border-l border-white/[0.08]">
      {cur.moves.map((m, k) => (
        <li key={k} className="relative py-1.5 pl-3.5 text-[12px]">
          <span className="absolute -left-[4.5px] top-3 h-2 w-2 rounded-full bg-sky-400/80" aria-hidden />
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[10.5px] text-slate-300">{m.activity ?? '—'}</span>
            <span className="text-slate-400">{activityLabel(m.activity) !== m.activity ? activityLabel(m.activity) : ''}</span>
            <span className="ml-auto text-[11px] text-slate-500">{fmt(m.at)}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
            {m.ctrNo ? (
              <button
                type="button"
                onClick={() => locateContainer(m.ctrNo!)}
                className="font-mono font-semibold text-slate-200 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-300"
                title={`Show ${m.ctrNo} in 3D`}
              >
                {m.ctrNo}
              </button>
            ) : (
              <span>—</span>
            )}
            {m.vesId && <span>{m.vesId}</span>}
            {m.status && (
              <span className="rounded bg-white/[0.06] px-1 font-mono text-slate-300" title={m.statusLabel ?? undefined}>
                {m.status}
                {m.statusLabel && <span className="ml-1 font-sans text-slate-400">{m.statusLabel.charAt(0) + m.statusLabel.slice(1).toLowerCase()}</span>}
              </span>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
