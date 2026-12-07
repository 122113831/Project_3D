/**
 * Anggaran model detail kontainer: berapa kontainer, bukan berapa blok.
 *
 * Dulu empat blok terdekat naik ke model detail utuh. Di data sekarang (±65
 * kontainer per blok) itu ±260 kontainer, tetapi di yard penuh (±800 per
 * blok) empat blok itu ±16 juta segitiga — terukur 15 fps di zoom dekat
 * (2026-12-03). Sekarang blok dipotong menurut kepadatannya (chunkSlotsFor), dan potongan
 * terdekat naik ke detail sampai jumlah kontainernya mencapai anggaran. Di
 * yard sepi hasilnya sama dengan dulu; di yard penuh bebannya tetap dibatasi.
 *
 * Berkas murni (tanpa three) supaya bisa diuji.
 */

/** Potongan tersempit, dalam slot 20ft: penuh 3 × 6 row × 5 tier = 90 kontainer. */
export const LOD_CHUNK_SLOTS = 3;

/** Isi sasaran satu potongan. */
export const LOD_CHUNK_TARGET = 90;

/**
 * Lebar potongan (slot) sebuah blok menurut kepadatannya: sasaran ±90
 * kontainer per potongan. Blok sepi menjadi SATU potongan utuh — memotongnya
 * hanya memecah tiap kelompok livery jadi banyak mesh kecil (terukur panggilan
 * GPU 388 → 627 dan zoom dekat 36 → 29 fps di data sekarang). Blok penuh
 * dipotong per LOD_CHUNK_SLOTS slot.
 */
export function chunkSlotsFor(slots: number, count: number): number {
  const s = Math.max(1, slots);
  return Math.min(s, Math.max(LOD_CHUNK_SLOTS, Math.ceil((LOD_CHUNK_TARGET * s) / Math.max(1, count))));
}

/**
 * Sampai sekian kontainer di seluruh yard, model detail semua potongan
 * dipasang sejak halaman dimuat (yang tampak tetap dibatasi anggaran). Di
 * yard kecil memasangnya saat didekati hanya membuat logo telat muncul; di
 * yard penuh (12rb) memasang semuanya menambah macet muat ±1 dtk.
 */
export const LOD_EAGER_MAX = 3000;

/** Paling banyak sekian kontainer bermodel detail (±2,5 juta segitiga GP). */
export const LOD_MAX_CONTAINERS = 300;

/**
 * Histeresis dalam kontainer: potongan yang SUDAH detail baru turun kalau
 * kumulatifnya melewati anggaran + ini. Tanpa ini potongan berjarak hampir
 * sama bertukar tiap frame saat kamera diorbit dan geometrinya berkedip.
 */
export const LOD_SLACK = 60;

/** Potongan LOD sebuah slot (indeks 0-based) untuk lebar potongan `width`. */
export const lodChunkOf = (bay: number, width: number = LOD_CHUNK_SLOTS) => Math.floor(Math.max(0, bay) / Math.max(1, width));

export type RankedChunk = { key: string; count: number; near: boolean };

/**
 * Potongan yang boleh detail. `ranked` sudah urut dari yang terdekat. Jumlah
 * kontainer dihitung kumulatif termasuk potongan yang tidak terpilih, jadi
 * urutan terdekat-dulu terjaga: potongan jauh yang kecil tidak menyerobot.
 */
export function selectNear(ranked: readonly RankedChunk[], budget: number, slack: number): Set<string> {
  const out = new Set<string>();
  let sum = 0;
  for (const r of ranked) {
    sum += r.count;
    if (sum <= budget || (r.near && sum <= budget + slack)) out.add(r.key);
    else if (sum > budget + slack) break;
  }
  return out;
}
