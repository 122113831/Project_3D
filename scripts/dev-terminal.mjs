/**
 * Menjalankan aplikasi dalam mode TERMINAL di port 3001, berdampingan dengan
 * server dev depo (port 3000):
 *
 *   npm run dev:terminal
 *
 * Variabel dari `.env.terminal.local` (SITE_TYPE=terminal, DB_* terminal)
 * dimasukkan ke proses SEBELUM Next memuat `.env`. Next tidak menimpa
 * variabel yang sudah ada, dan DB_* diutamakan atas DEPOT_DB_* — jadi `.env`
 * depo tetap utuh dan tidak ikut terbaca sebagai kredensial terminal.
 *
 * Folder build terpisah (.next-terminal) supaya dua server dev tidak saling
 * menimpa hasil kompilasi.
 *
 * Di server terminal sungguhan cukup isi `.env` dengan SITE_TYPE=terminal dan
 * DB_* terminal, lalu jalankan seperti biasa — skrip ini hanya untuk dev.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, '.env.terminal.local');
if (!fs.existsSync(file)) {
  console.error('Tidak ada .env.terminal.local. Isi minimal:\n  SITE_TYPE=terminal\n  DB_USER=...\n  DB_PASS=...\n  DB_CONNECT_STRING=...');
  process.exit(1);
}

const env = { ...process.env, NEXT_DIST_DIR: '.next-terminal' };
for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
if ((env.SITE_TYPE ?? '').trim().toLowerCase() !== 'terminal') {
  console.error('.env.terminal.local harus berisi SITE_TYPE=terminal');
  process.exit(1);
}

const port = process.env.PORT || '3001';
console.log(`[dev:terminal] SITE_TYPE=terminal, port ${port}, build di .next-terminal`);
const next = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const child = spawn(process.execPath, [next, 'dev', '-p', port], { cwd: root, env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
