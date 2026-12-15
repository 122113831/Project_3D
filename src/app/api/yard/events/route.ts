import { NextResponse } from 'next/server';
import { equipmentStatuses, hubStatus, ingestRaw, recentEvents, subscribe } from '@/lib/eventHub';

/**
 * Aliran kejadian ke peramban: gate, status alat, angkatan STS, lapangan.
 *
 * GET  — Server-Sent Events. Begitu tersambung, peramban menerima status hub,
 *        status semua alat yang diketahui (`equipment`), kejadian gate yang
 *        baru lewat (`recent`), lalu setiap kejadian baru menurut jenisnya:
 *        `trip`, `equipment`, `vessel`, `yard` (lihat hubEvents.ts). Ping
 *        tiap 20 detik menjaga proxy tidak memutus koneksi yang sepi.
 * POST — menyuntikkan satu pesan (atau daftar) dari luar broker: aplikasi
 *        lain, skrip uji, atau trigger. Bentuknya sama dengan pesan MQTT:
 *        pesan TOS (`act` + `data1`, lihat tosMessage.ts) atau format gate
 *        (normalizeEvent). Kalau EVENTS_SECRET diisi di .env, header
 *        `x-events-secret` harus cocok.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const enc = new TextEncoder();

export async function GET() {
  let cleanup: (() => void) | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) =>
        controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));

      send('status', hubStatus());
      // Kejadian yang baru saja lewat, supaya peramban yang terlambat masuk
      // tidak mulai dari layar kosong.
      for (const s of equipmentStatuses()) send('equipment', s);
      for (const e of recentEvents()) send('recent', e);
      // Angkatan STS / lapangan yang sudah lewat TIDAK diulang: isi kapal dan
      // lapangan sesudahnya sudah terbaca dari database.
      const unsub = subscribe((e) => send(e.type, e.type === 'trip' || e.type === 'equipment' ? e.e : e.m));
      const ping = setInterval(() => {
        try {
          controller.enqueue(enc.encode(`: ping\n\n`));
          send('status', hubStatus());
        } catch {
          cleanup?.();
        }
      }, 20_000);
      cleanup = () => {
        clearInterval(ping);
        unsub();
        cleanup = null;
      };
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

export async function POST(request: Request) {
  const secret = process.env.EVENTS_SECRET;
  if (secret && request.headers.get('x-events-secret') !== secret) {
    return NextResponse.json({ error: 'x-events-secret does not match' }, { status: 401 });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'body is not JSON' }, { status: 400 });
  }
  const accepted = ingestRaw(raw);
  if (accepted.length === 0) {
    return NextResponse.json(
      { error: 'no valid events — a TOS message (act + data1) or a gate event with ctrNo / CTR_NO is required' },
      { status: 400 },
    );
  }
  return NextResponse.json({ accepted: accepted.length, events: accepted });
}
