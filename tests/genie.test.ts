import { describe, expect, it } from 'vitest';
import { genieFrame, GENIE_OPEN } from '@/lib/genie';

const pts = (clip: string) =>
  clip
    .slice('polygon('.length, -1)
    .split(',')
    .map((p) => p.trim().split(' ').map(parseFloat) as [number, number]);
const scaleY = (t: string) => parseFloat(t.match(/scaleY\(([^)]+)\)/)![1]);
const translateY = (t: string) => parseFloat(t.match(/translateY\(([^)]+)px\)/)![1]);

describe('genieFrame', () => {
  it('terbuka penuh: tanpa transform dan tanpa pemotongan', () => {
    expect(genieFrame(1, 1000, 600, 500, 900)).toEqual(GENIE_OPEN);
  });

  it('tertutup: panel mengerut ke titik asal (di bawah panel)', () => {
    const f = genieFrame(0, 1000, 600, 300, 900);
    expect(f.opacity).toBe(0);
    expect(scaleY(f.transform)).toBeLessThan(0.01);
    expect(translateY(f.transform)).toBeCloseTo(900, 0);
  });

  it('di tengah jalan: leher menyempit di sisi titik, ujung jauh tetap lebar', () => {
    const f = genieFrame(0.4, 1000, 600, 300, 900);
    const p = pts(f.clipPath);
    const half = p.length / 2;
    const top = [p[0], p[p.length - 1]]; // baris paling atas: kiri & kanan
    const bottom = [p[half - 1], p[half]]; // baris paling bawah (dekat titik)
    expect(top[1][0] - top[0][0]).toBeGreaterThan(bottom[1][0] - bottom[0][0]);
    // pusat leher sudah bergeser dari tengah panel (500) ke arah titik (300)
    expect((bottom[0][0] + bottom[1][0]) / 2).toBeLessThan(450);
  });

  it('titik di atas panel: leher di tepi atas', () => {
    const f = genieFrame(0.4, 1000, 600, 700, -200);
    const p = pts(f.clipPath);
    const half = p.length / 2;
    // baris terakhir sisi kiri sekarang tepi atas (y kecil) dan sempit
    const nearRow = [p[half - 1], p[half]];
    const farRow = [p[0], p[p.length - 1]];
    expect(nearRow[0][1]).toBeLessThan(farRow[0][1]);
    expect(nearRow[1][0] - nearRow[0][0]).toBeLessThan(farRow[1][0] - farRow[0][0]);
  });
});
