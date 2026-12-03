import { describe, expect, it } from 'vitest';
import { isBrokenConnection } from '@/lib/dbHealth';

const err = (message: string, code?: string) => Object.assign(new Error(message), code ? { code } : {});

describe('isBrokenConnection (pool dibuang dan dibuat ulang setelah jaringan putus)', () => {
  it('recognises a connection cut by the network', () => {
    expect(isBrokenConnection(err('NJS-500: connection to Oracle Database was closed or broken', 'NJS-500'))).toBe(true);
    expect(isBrokenConnection(err('NJS-501: connection to host 10.0.0.1 port 1522 terminated unexpectedly'))).toBe(true);
    expect(isBrokenConnection(err('read ECONNRESET'))).toBe(true);
  });

  it('recognises a host that cannot be reached', () => {
    expect(isBrokenConnection(err('NJS-510: connection to host 10.0.0.1 port 1522 timed out.', 'NJS-510'))).toBe(true);
    expect(isBrokenConnection(err('ORA-03113: end-of-file on communication channel'))).toBe(true);
    expect(isBrokenConnection(err('ORA-12170: TNS:Connect timeout occurred'))).toBe(true);
  });

  it('recognises a query stopped by the per-call time limit', () => {
    expect(isBrokenConnection(err('NJS-123: call timeout of 45000 ms exceeded', 'NJS-123'))).toBe(true);
    expect(isBrokenConnection(err('DPI-1067: call timeout of 45000 ms exceeded with ORA-3156'))).toBe(true);
  });

  it('leaves ordinary SQL errors and a busy pool alone', () => {
    expect(isBrokenConnection(err('ORA-00942: table or view does not exist'))).toBe(false);
    expect(isBrokenConnection(err('ORA-00001: unique constraint violated'))).toBe(false);
    // Antrean penuh bukan koneksi rusak: membuang pool akan memutus query lain yang sehat.
    expect(isBrokenConnection(err('NJS-040: connection request timeout. Request exceeded "queueTimeout" of 60000'))).toBe(false);
    expect(isBrokenConnection(null)).toBe(false);
    expect(isBrokenConnection('NJS-500')).toBe(false);
  });
});
