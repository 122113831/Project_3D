/**
 * Mengenali galat Oracle yang berarti KONEKSINYA rusak (jaringan putus, host
 * tidak terjangkau, query dihentikan batas waktu), bukan galat SQL biasa.
 *
 * Setelah jaringan putus, koneksi di pool bisa menggantung di soket mati:
 * peminjamnya menunggu selamanya, pool habis, dan setiap permintaan sesudahnya
 * gagal NJS-040 (queueTimeout) walau jaringan sudah pulih. Galat yang dikenali
 * di sini membuat pool dibuang dan dibuat ulang (src/lib/depot.ts).
 *
 * NJS-040 sendiri sengaja TIDAK termasuk: antrean penuh bisa terjadi saat
 * query sehat sedang berjalan, dan membuang pool akan memutus semuanya.
 * Berkas murni (tanpa oracledb) supaya bisa diuji.
 */
const BROKEN = [
  /\bNJS-500\b/, // koneksi ditutup / rusak
  /\bNJS-501\b/, // koneksi terputus mendadak
  /\bNJS-503\b/, // koneksi ke host gagal
  /\bNJS-510\b/, // transportConnectTimeout
  /\bNJS-123\b/, // callTimeout (thin)
  /\bDPI-1067\b/, // callTimeout (thick)
  /\bDPI-1080\b/, // koneksi ditutup karena callTimeout
  /\bORA-03113\b/, // end-of-file on communication channel
  /\bORA-03114\b/, // not connected to ORACLE
  /\bORA-03135\b/, // connection lost contact
  /\bORA-12170\b/, // connect timeout
  /\bORA-12541\b/, // no listener
  /\bECONNRESET\b/,
  /\bETIMEDOUT\b/,
  /\bEPIPE\b/,
];

export function isBrokenConnection(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const { message, code } = e as { message?: unknown; code?: unknown };
  const text = `${typeof code === 'string' ? code : ''} ${typeof message === 'string' ? message : ''}`;
  return BROKEN.some((re) => re.test(text));
}
