/**
 * Pembangun model bertahap.
 *
 * Model kontainer realistis per livery (geometri + kanvas marka + material)
 * mahal dibuat: puluhan livery × 20/40ft dalam SATU render React terukur
 * sebagai long task 1–2,5 detik saat halaman dibuka — layar membeku. Di sini
 * model dibangun bertahap dalam giliran pendek (±32 ms, blok terdekat ke
 * kamera lebih dulu); pemanggil memakai level jauh (kotak sederhana) sampai
 * modelnya siap, lalu diberi tahu lewat `onModelBuilt` untuk menggambar ulang.
 *
 * Selama kamera digerakkan (scroll/drag) SELURUH rantai berhenti: pembangunan
 * model, render ulang, mulainya kompilasi shader (YardContainers), unggah
 * tekstur, dan kenaikan blok ke detail (lodRegistry). Semuanya dilanjutkan
 * begitu kamera diam ±0,35 dtk.
 *
 * Terukur (depo, Intel Iris, server dev hangat): sejak data siap, sebagian
 * besar logo tampil dalam ±2–5 dtk (semula bertahap ±17 dtk karena satu model
 * per giliran idle).
 */
const built = new Set<string>();
/**
 * Model yang menunggu dibangun. `priority` (opsional) dievaluasi SAAT memilih
 * model berikutnya — angka kecil lebih dulu. Pemanggil memberi jarak blok ke
 * kamera, jadi logo di blok yang sedang dilihat muncul paling awal dan
 * mengikuti kamera kalau pengguna sudah berpindah sebelum antrean habis.
 */
type Job = { build: () => void; priorities: (() => number)[] };
const queue = new Map<string, Job>();
const listeners = new Set<() => void>();
/** Pekerjaan kecil sisi GPU (unggah satu tekstur) yang juga menunggu waktu tenang. */
const tasks: (() => void)[] = [];
let scheduled = false;

type IdleWin = { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };

/**
 * Saat pengguna sedang menggerakkan kamera (scroll zoom, drag, sentuh),
 * pembangunan model DITUNDA: satu model memblokir main thread 100–550 ms, dan
 * terukur membuat zoom tepat setelah refresh tersendat (TBT 0,9–2,9 dtk).
 * Kotak sederhana (level jauh) tetap tampil; detail menyusul begitu input
 * berhenti selama INPUT_QUIET_MS.
 */
const INPUT_QUIET_MS = 350;
/** Jarak minimum antar pemberitahuan: tiap pemberitahuan = satu render ulang React seluruh lapangan. */
const NOTIFY_EVERY_MS = 400;
let lastInput = -Infinity;
let tracking = false;
let notifyTimer: ReturnType<typeof setTimeout> | null = null;
let lastNotify = -Infinity;

function trackInput() {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  const mark = () => {
    lastInput = performance.now();
  };
  const opts = { capture: true, passive: true } as const;
  window.addEventListener('wheel', mark, opts);
  window.addEventListener('pointerdown', mark, opts);
  window.addEventListener('touchmove', mark, opts);
  // Gerak pointer hanya dihitung saat tombol ditekan (drag orbit / geser).
  window.addEventListener('pointermove', (e) => { if (e.buttons) mark(); }, opts);
}

/**
 * true selama pengguna sedang menggerakkan kamera (input terakhir < INPUT_QUIET_MS
 * lalu). lodRegistry menahan KENAIKAN blok ke detail selama ini: menggambar
 * pertama kali ratusan kelompok detail saat zoom terukur menghentak GPU.
 */
export function inputActive(): boolean {
  trackInput();
  return performance.now() - lastInput < INPUT_QUIET_MS;
}

/** Selesai begitu kamera tidak sedang digerakkan (langsung bila sudah diam). */
export function whenQuiet(): Promise<void> {
  return new Promise((resolve) => {
    const check = () => (inputActive() ? setTimeout(check, 120) : resolve());
    check();
  });
}

function notify() {
  if (notifyTimer) return;
  const wait = Math.max(0, lastNotify + NOTIFY_EVERY_MS - performance.now());
  // Antrean habis: langsung, supaya model terakhir tidak tertahan.
  notifyTimer = setTimeout(
    function fire() {
      // Kamera sedang digerakkan: render ulang ditunda (render ulang memasang
      // kelompok detail baru dan memulai kompilasi shader — beban GPU tepat
      // saat zoom). Dicoba lagi sesudah input berhenti.
      if (inputActive()) {
        notifyTimer = setTimeout(fire, INPUT_QUIET_MS);
        return;
      }
      notifyTimer = null;
      lastNotify = performance.now();
      for (const l of listeners) l();
    },
    queue.size === 0 ? 0 : wait,
  );
}

function pump() {
  scheduled = false;
  if (queue.size === 0 && tasks.length === 0) return;
  const quiet = performance.now() - lastInput;
  if (quiet < INPUT_QUIET_MS) {
    // Masih ada input: coba lagi setelah jeda tenang.
    scheduled = true;
    setTimeout(pump, INPUT_QUIET_MS - quiet + 20);
    return;
  }
  // Tugas GPU dulu: murah, dan membuka jalan blok yang modelnya sudah jadi.
  // SATU per giliran, satu giliran per frame (bukan per giliran idle, yang
  // terukur hanya ±10/dtk dan menahan logo ±10 dtk setelah refresh). Tiga
  // per giliran sempat dicoba: jeda GPU saat zoom kembali muncul.
  if (tasks.length > 0) {
    for (let i = 0; i < TASKS_PER_SLICE && tasks.length > 0; i++) tasks.shift()!();
    schedule();
    return;
  }
  // Beberapa model per giliran sampai jatahnya habis. Rata-rata satu model
  // ±27 ms; dulu satu model per giliran idle membuat 68 model (±1,9 dtk
  // kerja) molor jadi ±17 dtk karena giliran idle jarang datang saat
  // lapangan sedang merender — logo baru muncul lama setelah refresh.
  const start = performance.now();
  let any = false;
  while (queue.size > 0 && (!any || performance.now() - start < SLICE_MS)) {
    const key = nextKey();
    const job = queue.get(key)!;
    queue.delete(key);
    try {
      job.build();
    } finally {
      built.add(key);
    }
    any = true;
  }
  if (any) notify();
  schedule();
}

/** Jatah satu giliran (ms): cukup untuk 1–2 model, di bawah ambang long task yang terasa. */
const SLICE_MS = 32;
/** Unggahan tekstur per giliran (satu giliran per frame). */
const TASKS_PER_SLICE = 1;

/** Model berprioritas terkecil (jarak terdekat ke kamera); tanpa prioritas = urutan masuk. */
function nextKey(): string {
  let best: string | null = null;
  let bestP = Infinity;
  for (const [key, job] of queue) {
    let p = Infinity;
    for (const f of job.priorities) {
      try {
        p = Math.min(p, f());
      } catch {
        /* prioritas rusak = paling akhir */
      }
    }
    if (best === null || p < bestP) {
      best = key;
      bestP = p;
    }
  }
  return best!;
}

function schedule() {
  if (scheduled || (queue.size === 0 && tasks.length === 0)) return;
  scheduled = true;
  trackInput();
  const w = (typeof window !== 'undefined' ? window : undefined) as IdleWin | undefined;
  // Model: giliran berikutnya segera (setTimeout 0 memberi jeda satu putaran
  // event loop — frame tetap bisa digambar di antaranya). Menunggu idle sejati
  // terlalu jarang saat lapangan sedang merender.
  // Tugas GPU: satu giliran per frame (16 ms), bukan menunggu idle sejati
  // yang jarang datang saat lapangan merender.
  if (tasks.length > 0) setTimeout(pump, 16);
  else if (queue.size > 0) setTimeout(pump, 0);
  else if (w?.requestIdleCallback) w.requestIdleCallback(pump, { timeout: 120 });
  else setTimeout(pump, 16);
}

/**
 * true bila model `key` sudah dibangun (aman dipanggil langsung, dari cache).
 * Bila belum: dijadwalkan dibangun dengan `build`, dan false.
 *
 * `priority` (opsional): dievaluasi saat memilih model berikutnya; angka kecil
 * dibangun lebih dulu. Satu model dipakai banyak blok — yang terkecil menang.
 */
export function ensureModel(key: string, build: () => void, priority?: () => number): boolean {
  if (built.has(key)) return true;
  const job = queue.get(key);
  if (!job) {
    queue.set(key, { build, priorities: priority ? [priority] : [] });
    schedule();
  } else if (priority && !job.priorities.includes(priority)) {
    job.priorities.push(priority);
  }
  return false;
}

/**
 * Jalankan `fn` di slot tenang berikutnya (tanpa input kamera), satu per slot.
 * Dipakai untuk mengunggah tekstur atlas ke GPU satu per satu: puluhan atlas
 * yang diunggah dalam SATU frame saat blok naik ke level dekat terukur
 * membuat GPU macet 0,2–0,9 dtk walau main thread bebas.
 */
export function idleTask(fn: () => void): Promise<void> {
  return new Promise((resolve) => {
    tasks.push(() => {
      try {
        fn();
      } finally {
        resolve();
      }
    });
    schedule();
  });
}

let compiling = 0;

/**
 * Catat satu kompilasi shader latar belakang (renderer.compileAsync) yang
 * sedang berjalan, sampai promise-nya selesai.
 */
export function trackCompile<T>(p: Promise<T>): Promise<T> {
  compiling += 1;
  return p.finally(() => {
    compiling -= 1;
  });
}

/**
 * true selama masih ada model yang menunggu dibangun atau shader yang sedang
 * dikompilasi. Kualitas adaptif menahan perubahan dpr selama ini: frame yang
 * lambat di masa ini sementara, dan mengubah ukuran kanvas (setSize) memaksa
 * GPU menyelesaikan kompilasi yang sedang berjalan — terukur memblokir
 * 0,3–4,3 dtk saat zoom tepat setelah refresh.
 */
export function isWarming(): boolean {
  return queue.size > 0 || tasks.length > 0 || compiling > 0;
}

/** Berlangganan pemberitahuan "satu model selesai dibangun". */
export function onModelBuilt(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Keadaan pemanasan saat ini (diagnostik; dipakai kait ?record dan uji). */
export function warmupStats() {
  return { built: built.size, queued: queue.size, tasks: tasks.length, compiling };
}
