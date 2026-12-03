import { searchExtra } from '@/lib/searchProviders';
import { blockCenter } from '@/lib/yard';
import { useYard } from '@/store/useYard';

/**
 * Aksi dari popup alat ke adegan 3D. Kontainer lapangan ditandai lewat
 * useYard.locate (kamera terbang + kotak sorot, sama dengan kotak cari);
 * yang tidak ada di lapangan dicari lewat pencari tambahan (mis. kontainer di
 * atas kapal milik modul dermaga), jadi kode ini tidak mengimpor dermaga.
 */
export function locateContainer(no: string): boolean {
  const q = no.replace(/\s+/g, '').toUpperCase();
  const { data, locate } = useYard.getState();
  const hit = (data?.blocks ?? []).flatMap((b) => b.containers).find((c) => c.no.replace(/\s+/g, '').toUpperCase() === q);
  if (hit) {
    locate(hit);
    return true;
  }
  const ext = searchExtra(q);
  if (ext) {
    ext.focus();
    return true;
  }
  return false;
}

/** Terbangkan kamera ke blok lapangan (mis. area kerja RTG). */
export function flyToBlock(blockId: string): boolean {
  const { data, flyTo } = useYard.getState();
  const b = data?.blocks.find((x) => x.id.toUpperCase() === blockId.toUpperCase());
  if (!b) return false;
  const [x, z] = blockCenter(b);
  flyTo(x, z, 90);
  return true;
}

/** Blok yang ada di lapangan (untuk menandai area kerja yang bisa diklik). */
export const hasBlock = (blockId: string) =>
  !!useYard.getState().data?.blocks.some((x) => x.id.toUpperCase() === blockId.toUpperCase());
