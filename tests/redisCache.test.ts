import net from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cacheKey, cached, encodeCommand, invalidate, parseReply, redisConfig, resetRedisForTests } from '@/lib/redisCache';

/** Server Redis tiruan: AUTH, SELECT, GET, SET (PX), DEL — cukup untuk cache. */
function fakeRedis(password: string) {
  const store = new Map<string, string>();
  const log: string[][] = [];
  const server = net.createServer((sock) => {
    let buf: Buffer = Buffer.alloc(0);
    let authed = false;
    sock.on('error', () => undefined); // klien memutus koneksi (mis. sandi salah)
    sock.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const r = parseReply(buf);
        if (!r) break;
        buf = buf.subarray(r.next);
        const args = r.value as string[];
        log.push(args);
        const [cmd, ...rest] = args;
        if (cmd === 'AUTH') {
          authed = rest[0] === password;
          sock.write(authed ? '+OK\r\n' : '-WRONGPASS invalid password\r\n');
        } else if (!authed) sock.write('-NOAUTH Authentication required.\r\n');
        else if (cmd === 'SELECT') sock.write('+OK\r\n');
        else if (cmd === 'GET') {
          const v = store.get(rest[0]);
          sock.write(v === undefined ? '$-1\r\n' : `$${Buffer.byteLength(v)}\r\n${v}\r\n`);
        } else if (cmd === 'SET') {
          store.set(rest[0], rest[1]);
          sock.write('+OK\r\n');
        } else if (cmd === 'DEL') {
          let n = 0;
          for (const k of rest) if (store.delete(k)) n++;
          sock.write(`:${n}\r\n`);
        } else sock.write(`-ERR unknown command '${cmd}'\r\n`);
      }
    });
  });
  return { server, store, log };
}

const fake = fakeRedis('rahasia-uji');
let port = 0;

beforeAll(async () => {
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', r));
  port = (fake.server.address() as net.AddressInfo).port;
});
afterAll(() => {
  resetRedisForTests();
  fake.server.close();
});
afterEach(() => {
  resetRedisForTests();
  fake.store.clear();
  fake.log.length = 0;
  delete process.env.REDIS_HOST;
  delete process.env.REDIS_PORT;
  delete process.env.REDIS_PASSWORD;
  delete process.env.REDIS_DB;
});

const useFake = (password = 'rahasia-uji') => {
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  process.env.REDIS_PASSWORD = password;
  process.env.REDIS_DB = '2';
};

describe('RESP', () => {
  it('encodes a command and parses every reply type, including split chunks', () => {
    expect(encodeCommand(['GET', 'kunci']).toString()).toBe('*2\r\n$3\r\nGET\r\n$5\r\nkunci\r\n');
    expect(parseReply(Buffer.from('+OK\r\n'))?.value).toBe('OK');
    expect(parseReply(Buffer.from(':3\r\n'))?.value).toBe(3);
    expect(parseReply(Buffer.from('$-1\r\n'))?.value).toBeNull();
    expect(parseReply(Buffer.from('$5\r\nhalo!\r\n'))?.value).toBe('halo!');
    expect(parseReply(Buffer.from('-ERR x\r\n'))?.value).toBeInstanceOf(Error);
    // Potongan belum lengkap: tunggu.
    expect(parseReply(Buffer.from('$5\r\nha'))).toBeNull();
    // Panjang dalam byte, bukan karakter.
    expect(parseReply(Buffer.from('$4\r\nlé!\r\n'))?.value).toBe('lé!');
  });
});

describe('redisConfig', () => {
  it('is off when REDIS_HOST is empty', () => {
    expect(redisConfig({})).toBeNull();
    expect(redisConfig({ REDIS_HOST: 'localhost', REDIS_PORT: '6380', REDIS_DB: '1' })).toEqual({ host: 'localhost', port: 6380, password: undefined, db: 1 });
  });
});

describe('cached (Oracle dibaca sekali, sisanya dari Redis)', () => {
  it('reads Oracle once and serves the next call from Redis', async () => {
    useFake();
    let loads = 0;
    const load = async () => ({ blocks: ['A'], n: ++loads });
    expect(await cached('k1', 10, load)).toEqual({ blocks: ['A'], n: 1 });
    await new Promise((r) => setTimeout(r, 30)); // SET dikirim tanpa ditunggu
    expect(await cached('k1', 10, load)).toEqual({ blocks: ['A'], n: 1 });
    expect(loads).toBe(1);
    const set = fake.log.find((a) => a[0] === 'SET');
    expect(set?.slice(3)).toEqual(['PX', '10000']);
    expect(fake.log.some((a) => a[0] === 'SELECT' && a[1] === '2')).toBe(true);
  });

  it('shares one Oracle read between simultaneous requests', async () => {
    useFake();
    let loads = 0;
    const load = () => new Promise<number>((r) => setTimeout(() => r(++loads), 40));
    const all = await Promise.all(Array.from({ length: 5 }, () => cached('k2', 10, load)));
    expect(all).toEqual([1, 1, 1, 1, 1]);
    expect(loads).toBe(1);
  });

  it('falls back to Oracle when Redis is down, without throwing', async () => {
    process.env.REDIS_HOST = '127.0.0.1';
    process.env.REDIS_PORT = '1'; // tidak ada yang mendengarkan
    let loads = 0;
    const load = async () => ++loads;
    expect(await cached('k3', 10, load)).toBe(1);
    expect(await cached('k3', 10, load)).toBe(2);
  });

  it('falls back to Oracle on a wrong password', async () => {
    useFake('salah');
    expect(await cached('k4', 10, async () => 'oracle')).toBe('oracle');
  });

  it('works without Redis configured', async () => {
    let loads = 0;
    expect(await cached('k5', 10, async () => ++loads)).toBe(1);
    expect(await cached('k5', 10, async () => ++loads)).toBe(2);
  });

  it('invalidate makes the next call read Oracle again', async () => {
    useFake();
    let loads = 0;
    const load = async () => ++loads;
    await cached('k6', 10, load);
    await new Promise((r) => setTimeout(r, 30));
    await invalidate('k6');
    expect(await cached('k6', 10, load)).toBe(2);
  });
});

describe('cacheKey', () => {
  it('separates sites and databases', () => {
    const a = cacheKey('depot', 'yard', { DEPOT_DB_USER: 'u', DEPOT_DB_CONNECT_STRING: 'h1/db' });
    const b = cacheKey('terminal', 'yard', { DEPOT_DB_USER: 'u', DEPOT_DB_CONNECT_STRING: 'h1/db' });
    const c = cacheKey('depot', 'yard', { DEPOT_DB_USER: 'u', DEPOT_DB_CONNECT_STRING: 'h2/db' });
    expect(new Set([a, b, c]).size).toBe(3);
    expect(a.startsWith('yard3d:depot:')).toBe(true);
  });
});
