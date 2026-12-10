import { siteType } from '@/lib/site/config';
import { cacheKey, invalidate } from '@/lib/redisCache';

type Env = Record<string, string | undefined>;

/**
 * Cache data lapangan (/api/yard) di Redis. Masa berlaku YARD_CACHE_TTL_SEC
 * (default 10 dtk; 0 = mati): pembukaan halaman berikutnya dalam rentang itu
 * tidak membaca Oracle lagi. Penulisan dari editor yard membuang cache ini
 * (invalidateYard) supaya hasilnya langsung terlihat.
 */
export function yardCacheTtl(env: Env = process.env): number {
  const v = env.YARD_CACHE_TTL_SEC;
  if (v === undefined || v.trim() === '') return 10;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export const yardCacheKey = () => cacheKey(siteType(), 'yard');

export const invalidateYard = () => invalidate(yardCacheKey());
