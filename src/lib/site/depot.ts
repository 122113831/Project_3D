import { fetchDepotYard, readContainer, readGateDay, readGateDays, readGateTrips, readLiveries } from '@/lib/depot';
import { readKpi } from '@/lib/depotKpi';
import { readEquipmentAreas, readEquipmentMoves, readEquipmentWork } from '@/lib/equipmentWork';
import {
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
import type { SiteSource } from './types';

/**
 * Sumber data DEPO: tabel CORE_YARD_BLOCK, YARD_ROWTIER, CONTAINER, GATE_HIST,
 * PRODUCTION_OPERATOR_NEW, JOB_ORDER (+ YARD_LAYOUT, YARD_LIVERY[_MAP]).
 *
 * Hanya membungkus fungsi yang sudah ada di depot.ts / depotKpi.ts /
 * depotWrite.ts — perilakunya sama persis dengan sebelum ada lapisan ini.
 */
export const depotSource: SiteSource = {
  type: 'depot',
  fetchYard: fetchDepotYard,
  readContainer,
  readGateDay,
  readGateDays,
  readGateTrips,
  readLiveries,
  readKpi,
  readEquipmentWork,
  readEquipmentMoves,
  readEquipmentAreas,
  writeTarget,
  createBlock,
  updatePlacement,
  resizeBlock,
  lockSlot,
  unlockSlot,
  unlockBlock,
  layoutCode,
  readLayout,
  writeLayout,
};
