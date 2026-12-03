import { describe, expect, it } from 'vitest';
import { isWarming, trackCompile } from '@/lib/modelWarmup';

describe('modelWarmup.isWarming', () => {
  it('true selama kompilasi shader latar belakang berjalan, false sesudahnya', async () => {
    expect(isWarming()).toBe(false);
    let done!: () => void;
    const p = trackCompile(new Promise<void>((r) => (done = r)));
    expect(isWarming()).toBe(true);
    done();
    await p;
    expect(isWarming()).toBe(false);
  });

  it('kompilasi yang gagal tetap dilepas dari hitungan', async () => {
    await trackCompile(Promise.reject(new Error('x'))).catch(() => undefined);
    expect(isWarming()).toBe(false);
  });
});

describe('modelWarmup.ensureModel prioritas', () => {
  it('model berprioritas terkecil (blok terdekat ke kamera) dibangun lebih dulu', async () => {
    const { ensureModel, warmupStats } = await import('@/lib/modelWarmup');
    const order: string[] = [];
    // Satu model ±40 ms supaya tiap giliran (32 ms) hanya membangun satu,
    // jadi urutan pilihannya terlihat.
    const slow = (name: string) => () => {
      const t = performance.now();
      while (performance.now() - t < 40) {
        /* sibuk */
      }
      order.push(name);
    };
    ensureModel('jauh', slow('jauh'), () => 300);
    ensureModel('dekat', slow('dekat'), () => 10);
    ensureModel('sedang', slow('sedang'), () => 120);
    for (let i = 0; i < 100 && warmupStats().queued > 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['dekat', 'sedang', 'jauh']);
    expect(ensureModel('dekat', slow('dekat'), () => 10)).toBe(true);
  });
});
