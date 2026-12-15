'use client';

import type { EquipmentState, EquipmentStatus } from '@/lib/tosMessage';
import { useStatusOf } from '@/store/useEquipmentStatus';

/** Teks dan warna tiap status (pesan TOS). */
export const STATUS_LOOK: Record<EquipmentState, { short: string; long: string; cls: string }> = {
  active: { short: 'ON', long: 'Logged in', cls: 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200' },
  standby: { short: 'STBY', long: 'Standby', cls: 'border-amber-300/70 bg-amber-400/20 text-amber-100' },
  logout: { short: 'OFF', long: 'Logged out', cls: 'border-slate-400/40 bg-slate-600/30 text-slate-300' },
};

/** "5 min ago" dari ISO. */
export function sinceText(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60} min ago` : `${Math.floor(h / 24)} d ago`;
}

export const statusTitle = (st: EquipmentStatus) =>
  `${STATUS_LOOK[st.state].long}${st.operator ? ` · operator ${st.operator}` : ''} · ${st.act} ${sinceText(st.at)} (TOS)`;

/**
 * Baris status di kartu alat: "Standby · operator 6009 · 5 min ago". Alat
 * tanpa pesan status: dikatakan terus terang, bukan dianggap mati.
 */
export function EquipmentStatusLine({ code }: { code: string }) {
  const st = useStatusOf(code);
  if (!st) {
    return <div className="mt-2 text-[11px] text-slate-500">No login/standby message from TOS yet</div>;
  }
  const look = STATUS_LOOK[st.state];
  return (
    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-300" title={statusTitle(st)}>
      <span className={`rounded border px-1 py-px text-[9px] font-bold leading-none tracking-wide ${look.cls}`}>{look.short}</span>
      <span className="font-semibold text-slate-100">{look.long}</span>
      {st.operator && <span>· operator {st.operator}</span>}
      <span className="text-slate-500">· {sinceText(st.at)}</span>
    </div>
  );
}

/**
 * Lencana kecil status alat (ON / STBY / OFF) dari pesan TOS. Tidak tampil
 * bila alat belum pernah mengirim status — "tidak diketahui" bukan "mati".
 */
export function EquipmentStatusBadge({ code }: { code: string }) {
  const st = useStatusOf(code);
  if (!st) return null;
  const look = STATUS_LOOK[st.state];
  return (
    <span title={statusTitle(st)} className={`rounded border px-1 py-px text-[9px] font-bold leading-none tracking-wide ${look.cls}`}>
      {look.short}
    </span>
  );
}
