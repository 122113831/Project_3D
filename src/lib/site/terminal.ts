import { WriteRefused } from '@/lib/depotWrite';
import { depotSource } from './depot';
import type { SiteSource } from './types';

/**
 * Sumber data TERMINAL: CORE_YARD_BLOCK, YARD_ROWTIER, ITEM_ACTIVE,
 * GATE_OPERATION, PRODUCTION_OPERATOR_NEW, CORE_ASSIGNED_PLAN_CTR
 * (+ YARD_LAYOUT, YARD_LIVERY[_MAP] di skema terminal).
 *
 * Fungsi BACA sama dengan depo: depot.ts / depotKpi.ts memilih SQL-nya sendiri
 * menurut SITE_TYPE (site/terminalSql.ts mengembalikan alias kolom yang sama),
 * jadi pemetaan, penyusun blok, dan aturan 40ft tidak disalin.
 *
 * TULIS: tabel blok & slot terminal milik TOS terminal dan strukturnya berbeda
 * (tanpa ID, SITE_ID, ROT_DEG) — aplikasi ini TIDAK menulis ke sana. Membuat,
 * mengubah ukuran, menggeser blok, dan mengunci slot ditolak. Yang boleh
 * ditulis hanya tata letak bersama (YARD_LAYOUT, baris TERMINAL), tetap
 * dijaga saklar DB_WRITE.
 */
const refuse = async (): Promise<never> => {
  throw new WriteRefused(
    'Block and slot editing is not available on the terminal: its block tables belong to the terminal TOS and are read-only for this app.',
  );
};

export const terminalSource: SiteSource = {
  ...depotSource,
  type: 'terminal',
  // Penulisan blok selalu mati di terminal; dialog blok baru membacanya dari sini.
  writeTarget: () => ({ ...depotSource.writeTarget(), enabled: false }),
  createBlock: refuse,
  updatePlacement: refuse,
  resizeBlock: refuse,
  lockSlot: refuse,
  unlockSlot: refuse,
  unlockBlock: refuse,
};
