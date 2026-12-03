import { afterEach, describe, expect, it, vi } from 'vitest';
import { YARD } from '@/lib/constants';
import { pairScale } from '@/lib/depot';
import { layoutCode, WriteRefused } from '@/lib/depotWrite';
import { cleanCode } from '@/lib/equipmentWork';
import { getSite } from '@/lib/site';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Kotak blok di dunia dengan skala s (mapX = tengah, mapY = tepi atas). */
const box = (b: { mapX: number; mapY: number; length: number; width: number }, s: number) => ({
  x0: b.mapX * s - b.length / 2,
  x1: b.mapX * s + b.length / 2,
  z0: b.mapY * s,
  z1: b.mapY * s + b.width,
});
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

describe('pairScale (susunan blok grid terminal)', () => {
  it('satu kolom: sama dengan aturan lama (lorong tersempit = YARD.gapZ)', () => {
    const blocks = [
      { mapX: 124, mapY: 127, length: 121.6, width: 14.5 },
      { mapX: 121, mapY: 283, length: 128, width: 17.4 },
      { mapX: 127, mapY: 567, length: 102.4, width: 14.5 },
    ];
    let legacy = 0;
    for (let i = 0; i < blocks.length - 1; i++) {
      legacy = Math.max(legacy, (blocks[i].width + YARD.gapZ) / (blocks[i + 1].mapY - blocks[i].mapY));
    }
    expect(pairScale(blocks)).toBeCloseTo(legacy, 9);
  });

  it('grid dua kolom (Y sama berdampingan): tidak ada dua blok bertindihan', () => {
    // Bentuk terminal dev: kolom 4x di X=72 (27 slot), kolom 5x di X=768 (12 slot).
    const blocks = [48, 192, 324, 456].flatMap((y, i) => [
      { mapX: 72, mapY: y, length: 27 * 6.4, width: 6 * 2.9 },
      { mapX: 768, mapY: y + (i === 0 ? 24 : 0), length: 12 * 6.4, width: 6 * 2.9 },
    ]);
    blocks.sort((a, b) => a.mapY - b.mapY || a.mapX - b.mapX);
    const s = pairScale(blocks);
    expect(s).toBeGreaterThan(0);
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) expect(overlap(box(blocks[i], s), box(blocks[j], s))).toBe(false);
    }
  });
});

describe('layoutCode per lokasi', () => {
  it('depo → DEPOT, terminal → TERMINAL, DEMO tetap DEMO', () => {
    vi.stubEnv('SITE_TYPE', '');
    expect(layoutCode('depot')).toBe('DEPOT');
    vi.stubEnv('SITE_TYPE', 'terminal');
    expect(layoutCode('depot')).toBe('TERMINAL');
    expect(layoutCode('demo')).toBe('DEMO');
  });
});

describe('sumber terminal', () => {
  it('menolak semua penulisan blok & slot, dan writeTarget selalu mati', async () => {
    vi.stubEnv('SITE_TYPE', 'terminal');
    vi.stubEnv('DB_WRITE', 'true');
    const site = getSite();
    expect(site.type).toBe('terminal');
    expect(site.writeTarget().enabled).toBe(false);
    await expect(site.createBlock({} as never)).rejects.toBeInstanceOf(WriteRefused);
    await expect(site.resizeBlock({} as never)).rejects.toBeInstanceOf(WriteRefused);
    await expect(site.lockSlot({} as never)).rejects.toBeInstanceOf(WriteRefused);
    await expect(site.unlockBlock('4A')).rejects.toBeInstanceOf(WriteRefused);
  });

  it('depo tetap memakai sumber depo', () => {
    vi.stubEnv('SITE_TYPE', 'depot');
    expect(getSite().type).toBe('depot');
  });
});

describe('cleanCode (kode alat di URL)', () => {
  it('huruf/angka saja, dinormalisasi besar', () => {
    expect(cleanCode(' rtg21 ')).toBe('RTG21');
    expect(cleanCode("RTG'; DROP")).toBeNull();
    expect(cleanCode('')).toBeNull();
    expect(cleanCode('A'.repeat(11))).toBeNull();
  });
});
