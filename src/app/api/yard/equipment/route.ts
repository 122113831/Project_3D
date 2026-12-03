import { NextResponse } from 'next/server';
import { cleanCode } from '@/lib/equipmentWork';
import { getSite } from '@/lib/site';

/**
 * GET /api/yard/equipment?code=RTG21 — detail kerja satu alat (rencana,
 * realisasi, penugasan, antrian). &part=moves — 30 gerakan terakhirnya.
 * Terminal: CORE_ASSIGNED_PLAN_CTR (rencana) + PRODUCTION_OPERATOR_NEW
 * (realisasi). Depo: hanya realisasi hari ini. Lihat src/lib/equipmentWork.ts.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  // areas=1: area kerja aktif semua alat lapangan (penamaan alat di 3D).
  if (params.get('areas') === '1') {
    try {
      return NextResponse.json(await getSite().readEquipmentAreas());
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 503 });
    }
  }
  const code = cleanCode(params.get('code'));
  if (!code) return NextResponse.json({ error: 'parameter code is required (letters/digits, max 10)' }, { status: 400 });
  try {
    // part=moves: 30 gerakan terakhir (dimuat saat tab Moves dibuka).
    if (params.get('part') === 'moves') return NextResponse.json(await getSite().readEquipmentMoves(code));
    return NextResponse.json(await getSite().readEquipmentWork(code));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[equipment] gagal membaca:', message);
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
