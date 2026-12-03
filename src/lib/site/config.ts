/**
 * Konfigurasi lokasi: depo atau terminal.
 *
 * Satu kode untuk keduanya. Yang membedakan hanya `.env` di server:
 *
 *   SITE_TYPE=depot      (bawaan bila kosong)
 *   SITE_TYPE=terminal
 *
 * Dibaca di SERVER, bukan lewat NEXT_PUBLIC_*: variabel NEXT_PUBLIC_ dibakar
 * ke bundel saat build, sehingga build depo tidak bisa dipakai di terminal.
 * Klien mengetahui jenis lokasinya dari `meta.site` di respons /api/yard.
 *
 * Kredensial database memakai nama generik DB_* dengan cadangan DEPOT_DB_*,
 * jadi `.env` depo yang sudah ada tetap jalan tanpa diubah.
 */

export type SiteType = 'depot' | 'terminal';

export const SITE_TYPES: readonly SiteType[] = ['depot', 'terminal'];

/**
 * Fitur yang dimiliki satu jenis lokasi. Tampilan bertanya "punya dermaga?",
 * bukan "apakah ini terminal?" — supaya perbedaan tidak tersebar sebagai
 * `if (site === 'terminal')` di banyak komponen.
 */
export type SiteCapabilities = {
  /** Dermaga, kapal, dan crane STS. */
  berth: boolean;
  /** Indikator job order terbuka. */
  jobOrders: boolean;
};

export const CAPABILITIES: Record<SiteType, SiteCapabilities> = {
  depot: { berth: false, jobOrders: true },
  terminal: { berth: true, jobOrders: false },
};

export class SiteConfigError extends Error {}

/** Jenis lokasi dari SITE_TYPE; kosong = depot. Nilai lain ditolak, tidak ditebak. */
export function siteType(env: NodeJS.ProcessEnv = process.env): SiteType {
  const raw = (env.SITE_TYPE ?? '').trim().toLowerCase();
  if (raw === '') return 'depot';
  if ((SITE_TYPES as readonly string[]).includes(raw)) return raw as SiteType;
  throw new SiteConfigError(`SITE_TYPE "${env.SITE_TYPE}" is not valid. Use one of: ${SITE_TYPES.join(', ')}.`);
}

export type SiteInfo = { type: SiteType; capabilities: SiteCapabilities };

export const siteInfo = (env: NodeJS.ProcessEnv = process.env): SiteInfo => {
  const type = siteType(env);
  return { type, capabilities: CAPABILITIES[type] };
};

/**
 * Variabel database: DB_<NAME>, dengan cadangan DEPOT_DB_<NAME>.
 * Contoh: dbEnv('USER') membaca DB_USER, lalu DEPOT_DB_USER.
 */
export function dbEnv(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const v = env[`DB_${name}`];
  return v !== undefined && v !== '' ? v : env[`DEPOT_DB_${name}`];
}
