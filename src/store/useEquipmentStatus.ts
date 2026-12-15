'use client';

import { create } from 'zustand';
import { normCode, type EquipmentStatus } from '@/lib/tosMessage';

/**
 * Status alat dari pesan TOS (login / logout / startStandby / stopStandby),
 * per kode alat yang dinormalkan (normCode). Diisi LiveFeed dari aliran
 * /api/yard/events — termasuk status semua alat yang sudah diketahui server
 * saat peramban tersambung. Alat tanpa pesan: tidak ada entri (tidak diketahui).
 */
type EquipmentStatusState = {
  byCode: Record<string, EquipmentStatus>;
  apply: (e: EquipmentStatus) => void;
};

export const useEquipmentStatus = create<EquipmentStatusState>((set) => ({
  byCode: {},
  apply: (e) => set((s) => ({ byCode: { ...s.byCode, [normCode(e.code)]: e } })),
}));

/** Status satu alat menurut kodenya (bentuk apa pun: "RTG 21", "rtg21"). */
export const useStatusOf = (code: string | null | undefined) =>
  useEquipmentStatus((s) => (code ? s.byCode[normCode(code)] : undefined));
