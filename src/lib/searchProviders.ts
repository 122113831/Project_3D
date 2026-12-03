/**
 * Pencari tambahan untuk kotak cari HUD.
 *
 * Kotak cari (SearchBar) mencari kontainer LAPANGAN dan truk. Modul lain —
 * mis. dermaga (src/dermaga), yang tahu kontainer di atas kapal — mendaftarkan
 * pencarinya di sini, jadi kode lapangan tidak perlu mengimpor modul itu dan
 * pemisahannya tetap terjaga. Pencari tambahan dipakai HANYA bila nomor tidak
 * ditemukan di lapangan.
 */
export type SearchHit = {
  /** Nomor yang ditemukan. */
  no: string;
  /** Keterangan lokasi singkat, mis. "MSS GRAPHENE · bay 01 · row 02 · tier 82". */
  where: string;
  /** Terbangkan kamera ke sana (dan tandai). */
  focus: () => void;
  /** Buka panel detail. */
  details?: () => void;
  /** Hapus penanda. */
  clear?: () => void;
};

export type SearchProvider = {
  search: (q: string) => SearchHit | null;
  /** Nomor untuk saran otomatis. */
  suggestions?: () => string[];
};

const providers = new Set<SearchProvider>();
const listeners = new Set<() => void>();

export function registerSearchProvider(p: SearchProvider): () => void {
  providers.add(p);
  listeners.forEach((l) => l());
  return () => {
    providers.delete(p);
    listeners.forEach((l) => l());
  };
}

/** Hasil pertama dari pencari tambahan, atau null. */
export function searchExtra(q: string): SearchHit | null {
  for (const p of providers) {
    const hit = p.search(q);
    if (hit) return hit;
  }
  return null;
}

export function extraSuggestions(): string[] {
  return [...providers].flatMap((p) => p.suggestions?.() ?? []);
}

/** Berlangganan perubahan daftar pencari / isinya (untuk saran otomatis). */
export function onSearchProvidersChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Dipanggil pencari saat isinya berubah (mis. data kapal baru dimuat). */
export function notifySearchProviders() {
  listeners.forEach((l) => l());
}
