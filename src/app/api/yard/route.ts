import { NextResponse } from 'next/server';
import { getSite, siteInfo } from '@/lib/site';
import { cached } from '@/lib/redisCache';
import { yardCacheKey, yardCacheTtl } from '@/lib/yardCache';

/**
 * Sumber data lapangan.
 *
 * Database Oracle lokasi ini; jenisnya (depo / terminal) dipilih SITE_TYPE di
 * .env — lihat src/lib/site. Sumber "demo" bangkitan sudah dihapus.
 * `meta.site` memberi tahu klien jenis lokasi dan fiturnya.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    // Redis (opsional, lihat src/lib/yardCache): Oracle dibaca sekali per
    // YARD_CACHE_TTL_SEC untuk semua peramban; Redis mati = Oracle langsung.
    const data = await cached(yardCacheKey(), yardCacheTtl(), () => getSite().fetchYard());
    return NextResponse.json({ ...data, meta: { ...data.meta, site: siteInfo() } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[depot] gagal membaca database:', message);
    // Status 503, bukan 500: ini kegagalan dependensi eksternal, dan pesannya
    // ikut dikirim supaya HUD bisa menampilkan sebabnya.
    return NextResponse.json(
      { error: `Failed to read the depot database: ${message}` },
      { status: 503 },
    );
  }
}
