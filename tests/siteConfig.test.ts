import { describe, expect, it } from 'vitest';
import { CAPABILITIES, dbEnv, SiteConfigError, siteInfo, siteType } from '@/lib/site/config';

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

describe('siteType', () => {
  it('kosong atau tidak diisi = depot (perilaku lama)', () => {
    expect(siteType(env({}))).toBe('depot');
    expect(siteType(env({ SITE_TYPE: '' }))).toBe('depot');
    expect(siteType(env({ SITE_TYPE: '  ' }))).toBe('depot');
  });

  it('menerima depot / terminal tanpa peduli huruf besar-kecil dan spasi', () => {
    expect(siteType(env({ SITE_TYPE: 'Terminal ' }))).toBe('terminal');
    expect(siteType(env({ SITE_TYPE: 'DEPOT' }))).toBe('depot');
  });

  it('nilai lain ditolak dengan pesan jelas, tidak ditebak', () => {
    expect(() => siteType(env({ SITE_TYPE: 'pelabuhan' }))).toThrow(SiteConfigError);
    expect(() => siteType(env({ SITE_TYPE: 'pelabuhan' }))).toThrow(/depot, terminal/);
  });
});

describe('siteInfo', () => {
  it('membawa kemampuan sesuai jenis lokasi', () => {
    expect(siteInfo(env({}))).toEqual({ type: 'depot', capabilities: CAPABILITIES.depot });
    expect(siteInfo(env({ SITE_TYPE: 'terminal' })).capabilities.berth).toBe(true);
    expect(siteInfo(env({})).capabilities.berth).toBe(false);
  });
});

describe('dbEnv', () => {
  it('DB_* diutamakan', () => {
    expect(dbEnv('USER', env({ DB_USER: 'baru', DEPOT_DB_USER: 'lama' }))).toBe('baru');
  });

  it('cadangan DEPOT_DB_* supaya .env depo lama tetap jalan', () => {
    expect(dbEnv('USER', env({ DEPOT_DB_USER: 'lama' }))).toBe('lama');
    expect(dbEnv('WRITE', env({ DB_WRITE: '', DEPOT_DB_WRITE: 'true' }))).toBe('true');
  });

  it('tidak ada keduanya = undefined', () => {
    expect(dbEnv('PASS', env({}))).toBeUndefined();
  });
});
