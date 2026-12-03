import type { fetchDepotYard, readContainer, readGateDay, readGateDays, readGateTrips, readLiveries } from '@/lib/depot';
import type { readKpi } from '@/lib/depotKpi';
import type { readEquipmentAreas, readEquipmentMoves, readEquipmentWork } from '@/lib/equipmentWork';
import type {
  createBlock,
  layoutCode,
  lockSlot,
  readLayout,
  resizeBlock,
  unlockBlock,
  unlockSlot,
  updatePlacement,
  writeLayout,
  writeTarget,
} from '@/lib/depotWrite';
import type { SiteType } from './config';

/**
 * Kontrak satu sumber data lokasi (depo / terminal).
 *
 * Bentuknya diambil dari fungsi depo yang sudah berjalan, jadi sumber
 * terminal WAJIB mengembalikan data dengan bentuk yang sama (YardData,
 * GateTrip, …). Tabel boleh beda; tampilan 3D tidak perlu tahu.
 */
export type SiteSource = {
  type: SiteType;
  // --- baca ---
  fetchYard: typeof fetchDepotYard;
  readContainer: typeof readContainer;
  readGateDay: typeof readGateDay;
  readGateDays: typeof readGateDays;
  readGateTrips: typeof readGateTrips;
  readLiveries: typeof readLiveries;
  readKpi: typeof readKpi;
  /** Rencana vs realisasi satu alat (klik papan nama alat). */
  readEquipmentWork: typeof readEquipmentWork;
  /** 30 gerakan terakhir satu alat (tab Moves di popup alat). */
  readEquipmentMoves: typeof readEquipmentMoves;
  /** Area kerja aktif semua alat lapangan (kode DB alat per blok). */
  readEquipmentAreas: typeof readEquipmentAreas;
  // --- tulis (editor; dijaga saklar DB_WRITE) ---
  writeTarget: typeof writeTarget;
  createBlock: typeof createBlock;
  updatePlacement: typeof updatePlacement;
  resizeBlock: typeof resizeBlock;
  lockSlot: typeof lockSlot;
  unlockSlot: typeof unlockSlot;
  unlockBlock: typeof unlockBlock;
  // --- tata letak bersama (YARD_LAYOUT) ---
  layoutCode: typeof layoutCode;
  readLayout: typeof readLayout;
  writeLayout: typeof writeLayout;
};
