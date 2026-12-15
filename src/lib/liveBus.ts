import type { VesselMove, YardMove } from './tosMessage';
import type { YardContainer } from './types';

/**
 * Bus di PERAMBAN untuk kejadian TOS yang bukan perjalanan truk: angkatan STS
 * (`vessel`) dan kontainer masuk/keluar blok (`yard`). LiveFeed (kode
 * lapangan) menyiarkan; modul dermaga dan lapangan berlangganan sendiri — jadi
 * kode lapangan tidak perlu mengimpor modul dermaga.
 */
const make = <T,>() => {
  const ls = new Set<(m: T) => void>();
  return {
    on: (l: (m: T) => void) => {
      ls.add(l);
      return () => {
        ls.delete(l);
      };
    },
    emit: (m: T) => {
      for (const l of ls) {
        try {
          l(m);
        } catch (e) {
          console.error('[liveBus]', e);
        }
      }
    },
  };
};

const vessel = make<VesselMove>();
const yard = make<YardMove>();

/**
 * Data kontainer yang baru berpindah antara kapal dan lapangan, per nomor:
 * STS yang membongkar menitipkannya untuk `stackDisc` (muncul di blok), RTG
 * yang mengangkat (`unstackLoad`) menitipkannya untuk `load` (naik kapal).
 */
const carried = new Map<string, YardContainer>();
const CARRIED_MAX = 500;
export function rememberContainer(c: YardContainer) {
  carried.delete(c.no);
  carried.set(c.no, c);
  if (carried.size > CARRIED_MAX) carried.delete(carried.keys().next().value!);
}
export const recallContainer = (no: string) => carried.get(no.trim().toUpperCase()) ?? null;

export const onVesselMove = vessel.on;
export const emitVesselMove = vessel.emit;
export const onYardMove = yard.on;
export const emitYardMove = yard.emit;
