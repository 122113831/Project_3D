import { normalizeEvent, type LiveEvent } from './liveEvents';
import { parseTos, type EquipmentStatus, type VesselMove, type YardMove } from './tosMessage';

/**
 * Semua jenis kejadian yang lewat hub (/api/yard/events) — MURNI.
 *
 *   trip       kejadian gate (format lama, normalizeEvent) + relokasi SHIFT
 *   equipment  status alat (pesan TOS login/logout/standby)
 *   vessel     angkatan STS (pesan TOS discharge/load/shiftingVessel)
 *   yard       kontainer masuk/keluar blok (pesan TOS stackDisc/unstackLoad)
 */
export type HubEvent =
  | { type: 'trip'; e: LiveEvent }
  | { type: 'equipment'; e: EquipmentStatus }
  | { type: 'vessel'; m: VesselMove }
  | { type: 'yard'; m: YardMove };

/**
 * Satu pesan (atau daftar pesan) apa adanya → kejadian hub. Pesan TOS dicoba
 * lebih dulu (punya `act`); selain itu format gate lama. `shifting` TOS
 * dijadikan relokasi SHIFT yang sudah dikenal peramban (RTG memindah di blok).
 */
export function toHubEvents(raw: unknown, at: string = new Date().toISOString()): HubEvent[] {
  const out: HubEvent[] = [];
  for (const it of Array.isArray(raw) ? raw : [raw]) {
    const tos = parseTos(it, at);
    if (tos?.type === 'equipment') out.push({ type: 'equipment', e: tos.e });
    else if (tos?.type === 'vessel') out.push({ type: 'vessel', m: tos.m });
    else if (tos?.type === 'yard' && tos.m.act === 'shifting') {
      if (tos.m.to) {
        out.push({
          type: 'trip',
          e: { jobNo: '', ctrNo: tos.m.ctrNo, truckNo: '', flow: 'R', kind: 'SHIFT', at, position: tos.m.to, equipment: tos.m.equipment },
        });
      }
    } else if (tos?.type === 'yard') out.push({ type: 'yard', m: tos.m });
    else if (it && typeof it === 'object' && 'act' in it) {
      // Pesan TOS yang tidak digambar (receiving, delivery, …): bukan kejadian gate lama.
      continue;
    } else {
      const e = normalizeEvent(it);
      if (e) out.push({ type: 'trip', e });
    }
  }
  return out;
}
