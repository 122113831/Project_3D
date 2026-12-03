'use client';

import { nf } from '../ui';

/** Potongan kecil yang dipakai bersama tab-tab popup alat. */

export const fmt = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—';

export function Num({ label, value, tone = 'text-slate-50', small }: { label: string; value: number; tone?: string; small?: boolean }) {
  return (
    <div className="rounded-[11px] bg-white/[0.06] px-2.5 py-2">
      <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500">{label}</div>
      <div className={`mt-1 font-mono ${small ? 'text-[15px]' : 'text-[20px]'} font-semibold tabular-nums tracking-tight ${tone}`}>
        {nf(value)}
      </div>
    </div>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-3.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500">{children}</h3>;
}

export function Bar({ value, total, tone = 'bg-emerald-400', label }: { value: number; total: number; tone?: string; label: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={`h-full rounded-full ${tone} transition-[width] duration-500`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="mt-1.5 rounded-lg bg-white/[0.04] px-3 py-3 text-[12px] text-slate-400">{children}</div>;
}

/** Arti singkat kode aktivitas PRODUCTION_OPERATOR_NEW. */
export const ACTIVITY_LABEL: Record<string, string> = {
  LOAD: 'Load',
  DISC: 'Discharge',
  UNST: 'Unstack',
  UNSTC: 'Unstack',
  MOVE: 'Move / stack',
  TRUCK: 'Truck',
  SHIF: 'Shift on board',
  SHIFT: 'Shift',
  SHFS: 'Shift in yard',
  SHFL: 'Shift in yard',
  HATCH: 'Hatch cover',
  STAY: 'Stay on board',
};

export const activityLabel = (a: string | null) => (a ? (ACTIVITY_LABEL[a] ?? a) : '—');

/** Kode rencana + artinya dari MASTER_INTERN_STATUS, mis. "55 · Unstack load". */
export function PlanCode({ code, label }: { code: string | null; label: string | null }) {
  if (!code) return null;
  return (
    <span
      className="rounded bg-white/[0.06] px-1 font-mono text-[10.5px] text-slate-300"
      title={label ? `PLAN_CODE ${code}: ${label}` : `PLAN_CODE ${code}: not listed in MASTER_INTERN_STATUS`}
    >
      {code}
      <span className="ml-1 font-sans normal-case text-slate-400">{label ? cap(label) : '?'}</span>
    </span>
  );
}

const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
