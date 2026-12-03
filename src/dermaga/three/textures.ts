import * as THREE from 'three';

/**
 * Tekstur kanvas dermaga — dibuat sekali per sesi (lazy), dipakai bersama.
 * Semua prosedural: tidak ada berkas gambar tambahan untuk diunduh.
 */

const cache = new Map<string, THREE.Texture>();

function canvasTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true) {
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  cache.set(key, t);
  return t;
}

/** Bilangan acak deterministik (supaya tekstur sama tiap muat). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Beton lantai dermaga: noda, retak sambungan tiap 10 m. Satu ubin = 20 m. */
export function concreteTexture() {
  return canvasTex('concrete', 512, 512, (g) => {
    const r = rng(7);
    g.fillStyle = '#9a9a94';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2600; i++) {
      const v = 120 + r() * 60;
      g.fillStyle = `rgba(${v},${v},${v - 4},${0.08 + r() * 0.1})`;
      const s = 1 + r() * 6;
      g.fillRect(r() * 512, r() * 512, s, s);
    }
    for (let i = 0; i < 24; i++) {
      g.fillStyle = `rgba(60,58,52,${0.05 + r() * 0.07})`;
      g.beginPath();
      g.ellipse(r() * 512, r() * 512, 10 + r() * 50, 6 + r() * 30, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(55,55,50,0.55)';
    g.lineWidth = 2;
    for (const p of [0, 256]) {
      g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 512); g.stroke();
      g.beginPath(); g.moveTo(0, p); g.lineTo(512, p); g.stroke();
    }
  });
}

/** Muka dinding dermaga: beton basah, lumut di dekat air (bawah tekstur). */
export function quayWallTexture() {
  return canvasTex('quaywall', 256, 256, (g) => {
    const r = rng(11);
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#8d8c86');
    grd.addColorStop(0.55, '#76756e');
    grd.addColorStop(0.8, '#4d5a46');
    grd.addColorStop(1, '#2e3a2c');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(30,30,25,${r() * 0.12})`;
      g.fillRect(r() * 256, r() * 256, 1 + r() * 3, 2 + r() * 10);
    }
    g.fillStyle = 'rgba(40,40,36,0.5)';
    for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 2, 256);
  });
}

/**
 * Peta normal riak air: jumlah beberapa gelombang sinus berarah, dipanggang
 * ke kanvas yang bisa diulang tanpa sambungan.
 */
export function waterNormalTexture() {
  const key = 'waternormal';
  const hit = cache.get(key);
  if (hit) return hit;
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  const waves = [
    { kx: 1, ky: 2, a: 1 }, { kx: 3, ky: -1, a: 0.6 }, { kx: -2, ky: 5, a: 0.4 },
    { kx: 6, ky: 3, a: 0.25 }, { kx: -7, ky: -4, a: 0.2 }, { kx: 11, ky: -9, a: 0.12 },
  ];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let dx = 0, dy = 0;
      for (const w of waves) {
        const ph = ((w.kx * x + w.ky * y) / N) * Math.PI * 2;
        const c = Math.cos(ph) * w.a;
        dx += c * w.kx;
        dy += c * w.ky;
      }
      const n = new THREE.Vector3(-dx * 0.06, -dy * 0.06, 1).normalize();
      const i = (y * N + x) * 4;
      data[i] = (n.x * 0.5 + 0.5) * 255;
      data[i + 1] = (n.y * 0.5 + 0.5) * 255;
      data[i + 2] = (n.z * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  cache.set(key, t);
  return t;
}

/** Nama kapal untuk haluan / buritan: huruf putih di atas lambung gelap. */
export function nameTexture(name: string, hull: string) {
  return canvasTex(`name:${name}:${hull}`, 1024, 128, (g) => {
    g.fillStyle = hull;
    g.fillRect(0, 0, 1024, 128);
    g.fillStyle = '#f4f4f0';
    g.font = 'bold 84px Arial, Helvetica, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(name.toUpperCase(), 512, 68, 1000);
  }, false);
}

/** Rusuk kontainer (abu-abu, dikalikan warna instance). Ubin = satu sisi kontainer. */
export function corrugationTexture() {
  return canvasTex('corrugation', 128, 32, (g) => {
    for (let x = 0; x < 128; x++) {
      const v = 200 + Math.round(Math.sin((x / 128) * Math.PI * 2 * 18) * 38);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, 0, 1, 32);
    }
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, 0, 128, 2);
    g.fillRect(0, 30, 128, 2);
    g.fillRect(0, 0, 2, 32);
    g.fillRect(126, 0, 2, 32);
  });
}
