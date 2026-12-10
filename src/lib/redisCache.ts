import net from 'node:net';
import { createHash } from 'node:crypto';

type Env = Record<string, string | undefined>;

/**
 * Cache bersama hasil baca Oracle di Redis (opsional).
 *
 * Kalau REDIS_HOST kosong, atau Redis tidak bisa dihubungi, semua pemanggil
 * langsung membaca Oracle seperti sebelumnya — Redis hanya mempercepat, tidak
 * pernah menjadi syarat. Redis yang mati dicoba lagi setelah REDIS_RETRY_MS.
 *
 * Klien RESP kecil di atas `net`, bukan paket `redis`: hanya butuh AUTH,
 * SELECT, GET, SET PX, dan DEL, dan registry npm tidak terjangkau dari
 * jaringan kantor (TLS dicegat). Perintah dikirim berurutan di satu koneksi;
 * Redis membalas sesuai urutan kirim, jadi antrean FIFO cukup.
 */

export type RedisConfig = { host: string; port: number; password?: string; db: number };

export function redisConfig(env: Env = process.env): RedisConfig | null {
  const host = env.REDIS_HOST?.trim();
  if (!host) return null;
  return {
    host,
    port: Number(env.REDIS_PORT) || 6379,
    password: env.REDIS_PASSWORD || undefined,
    db: Number(env.REDIS_DB) || 0,
  };
}

/** Batas tunggu sambung & per perintah: Redis lambat tidak boleh memperlambat halaman. */
const TIMEOUT_MS = 800;
/** Redis gagal: jangan dicoba lagi selama ini (Oracle langsung). */
const REDIS_RETRY_MS = 30_000;

type Reply = string | number | null | Reply[];
type Pending = { resolve: (r: Reply) => void; reject: (e: Error) => void };

/** Satu perintah dalam format RESP. */
export function encodeCommand(args: readonly string[]): Buffer {
  const parts = [`*${args.length}\r\n`];
  for (const a of args) parts.push(`$${Buffer.byteLength(a)}\r\n${a}\r\n`);
  return Buffer.from(parts.join(''));
}

/**
 * Urai satu balasan RESP dari `buf` mulai `pos`. Mengembalikan null kalau
 * datanya belum lengkap (tunggu potongan berikut).
 */
export function parseReply(buf: Buffer, pos = 0): { value: Reply | Error; next: number } | null {
  const eol = buf.indexOf('\r\n', pos);
  if (eol < 0) return null;
  const type = String.fromCharCode(buf[pos]);
  const line = buf.toString('utf8', pos + 1, eol);
  const after = eol + 2;
  switch (type) {
    case '+':
      return { value: line, next: after };
    case '-':
      return { value: new Error(line), next: after };
    case ':':
      return { value: Number(line), next: after };
    case '$': {
      const len = Number(line);
      if (len < 0) return { value: null, next: after };
      if (buf.length < after + len + 2) return null;
      return { value: buf.toString('utf8', after, after + len), next: after + len + 2 };
    }
    case '*': {
      const n = Number(line);
      if (n < 0) return { value: null, next: after };
      const out: Reply[] = [];
      let p = after;
      for (let i = 0; i < n; i++) {
        const r = parseReply(buf, p);
        if (!r) return null;
        if (r.value instanceof Error) return r;
        out.push(r.value);
        p = r.next;
      }
      return { value: out, next: p };
    }
    default:
      return { value: new Error(`RESP: unknown reply type ${JSON.stringify(type)}`), next: buf.length };
  }
}

class RespClient {
  private socket: net.Socket | null = null;
  private ready: Promise<void> | null = null;
  private queue: Pending[] = [];
  private buf: Buffer = Buffer.alloc(0);

  constructor(private readonly cfg: RedisConfig) {}

  private fail(err: Error) {
    const q = this.queue;
    this.queue = [];
    for (const p of q) p.reject(err);
    this.socket?.destroy();
    this.socket = null;
    this.ready = null;
    this.buf = Buffer.alloc(0);
  }

  private connect(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const s = net.createConnection({ host: this.cfg.host, port: this.cfg.port });
      this.socket = s;
      s.setNoDelay(true);
      s.setTimeout(TIMEOUT_MS, () => {
        const e = new Error('Redis connect timeout');
        reject(e);
        this.fail(e);
      });
      s.on('data', (chunk: Buffer) => this.onData(chunk));
      s.on('error', (e) => {
        reject(e);
        this.fail(e);
      });
      s.on('close', () => this.fail(new Error('Redis connection closed')));
      s.once('connect', () => {
        s.setTimeout(0);
        const init: Promise<Reply>[] = [];
        if (this.cfg.password) init.push(this.raw(['AUTH', this.cfg.password]));
        if (this.cfg.db) init.push(this.raw(['SELECT', String(this.cfg.db)]));
        Promise.all(init).then(() => resolve(), (e: Error) => {
          reject(e);
          this.fail(e);
        });
      });
    });
    return this.ready;
  }

  private onData(chunk: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    let pos = 0;
    for (;;) {
      const r = parseReply(this.buf, pos);
      if (!r) break;
      pos = r.next;
      const p = this.queue.shift();
      if (p) {
        if (r.value instanceof Error) p.reject(r.value);
        else p.resolve(r.value);
      }
    }
    this.buf = pos >= this.buf.length ? Buffer.alloc(0) : this.buf.subarray(pos);
  }

  private raw(args: readonly string[]): Promise<Reply> {
    return new Promise<Reply>((resolve, reject) => {
      const s = this.socket;
      if (!s) return reject(new Error('Redis not connected'));
      const timer = setTimeout(() => {
        const e = new Error(`Redis ${args[0]} timeout`);
        reject(e);
        this.fail(e);
      }, TIMEOUT_MS);
      this.queue.push({
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      s.write(encodeCommand(args));
    });
  }

  async command(args: readonly string[]): Promise<Reply> {
    await this.connect();
    return this.raw(args);
  }

  close() {
    this.socket?.end();
    this.fail(new Error('Redis client closed'));
  }
}

type State = { client: RespClient | null; key: string; downUntil: number; inflight: Map<string, Promise<unknown>> };
const g = globalThis as unknown as { __yardRedis?: State };
// Disimpan di globalThis: HMR Next.js memuat ulang modul, koneksi jangan menumpuk.
const state: State = (g.__yardRedis ??= { client: null, key: '', downUntil: 0, inflight: new Map() });

function client(): RespClient | null {
  const cfg = redisConfig();
  if (!cfg) return null;
  if (Date.now() < state.downUntil) return null;
  const key = `${cfg.host}:${cfg.port}/${cfg.db}`;
  if (!state.client || state.key !== key) {
    state.client?.close();
    state.client = new RespClient(cfg);
    state.key = key;
  }
  return state.client;
}

function markDown(err: unknown) {
  if (Date.now() >= state.downUntil) {
    console.warn('[redis] tidak tersedia, membaca Oracle langsung:', err instanceof Error ? err.message : String(err));
  }
  state.downUntil = Date.now() + REDIS_RETRY_MS;
}

/** Awalan kunci: lokasi + database, supaya depo dan terminal tidak tertukar walau Redis-nya sama. */
export function cacheKey(site: string, name: string, env: Env = process.env): string {
  const db = createHash('sha1')
    .update(`${env.DEPOT_DB_USER ?? ''}@${env.DEPOT_DB_CONNECT_STRING ?? ''}`)
    .digest('hex')
    .slice(0, 10);
  return `yard3d:${site}:${db}:${name}`;
}

/**
 * Nilai dari Redis kalau masih ada, kalau tidak dari `load()` lalu disimpan
 * `ttlSec` detik. Permintaan bersamaan untuk kunci yang sama di proses ini
 * berbagi satu `load()` — sepuluh peramban yang membuka halaman bersamaan
 * tidak membuat sepuluh query Oracle (pool penuh = NJS-040).
 */
export async function cached<T>(key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  const c = ttlSec > 0 ? client() : null;
  if (c) {
    try {
      const hit = await c.command(['GET', key]);
      if (typeof hit === 'string') return JSON.parse(hit) as T;
    } catch (e) {
      markDown(e);
    }
  }
  const running = state.inflight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const p = load().finally(() => state.inflight.delete(key));
  state.inflight.set(key, p);
  const value = await p;
  const c2 = ttlSec > 0 ? client() : null;
  if (c2) {
    c2.command(['SET', key, JSON.stringify(value), 'PX', String(Math.round(ttlSec * 1000))]).catch(markDown);
  }
  return value;
}

/** Buang kunci sesudah data ditulis (editor yard), supaya pembaca berikut melihat yang baru. */
export async function invalidate(...keys: string[]): Promise<void> {
  const c = client();
  if (!c || keys.length === 0) return;
  try {
    await c.command(['DEL', ...keys]);
  } catch (e) {
    markDown(e);
  }
}

/** Untuk uji: lupakan koneksi & status gagal. */
export function resetRedisForTests() {
  state.client?.close();
  state.client = null;
  state.key = '';
  state.downUntil = 0;
  state.inflight.clear();
}
