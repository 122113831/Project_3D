import { NextResponse } from 'next/server';
import { dermagaEnabled, readCraneWork, readDermaga } from '@/dermaga/server/read';

/**
 * GET /api/dermaga            → data dermaga (dermaga, crane STS, kapal tambat)
 * GET /api/dermaga?crane=QC01 → rencana vs realisasi satu crane STS
 *
 * Modul dermaga terpisah (src/dermaga). Saklar DERMAGA_ENABLED=true di .env;
 * bila mati, jawabannya { enabled: false } dan tampilan tidak menggambar apa pun.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const crane = new URL(request.url).searchParams.get('crane');
  try {
    if (crane !== null) {
      if (!dermagaEnabled()) return NextResponse.json({ error: 'dermaga disabled' }, { status: 404 });
      const code = crane.trim().toUpperCase();
      if (!/^[A-Z0-9]{1,10}$/.test(code)) return NextResponse.json({ error: 'invalid crane code' }, { status: 400 });
      return NextResponse.json(await readCraneWork(code));
    }
    return NextResponse.json(await readDermaga());
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[dermaga] gagal membaca:', message);
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
