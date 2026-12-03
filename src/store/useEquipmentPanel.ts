import { create } from 'zustand';

/** Titik dunia tempat kartu ringkas alat menempel (atas papan nama alat). */
export type PeekAnchor = { x: number; y: number; z: number };

/**
 * Popup alat, dua tingkat:
 * - peek: kartu ringkas yang muncul DI DEKAT alat yang diklik (EquipmentPeek);
 * - code: panel detail lengkap di kolom kiri (EquipmentWorkPanel), dibuka
 *   lewat tombol Details di kartu ringkas.
 */
type EquipmentPanelState = {
  code: string | null;
  type: string | null;
  peek: { code: string; type: string; anchor: PeekAnchor } | null;
  open: (code: string, type: string) => void;
  close: () => void;
  peekAt: (code: string, type: string, anchor: PeekAnchor) => void;
  closePeek: () => void;
};

export const useEquipmentPanel = create<EquipmentPanelState>((set) => ({
  code: null,
  type: null,
  peek: null,
  // Detail lengkap dibuka: kartu ringkas tidak perlu lagi.
  open: (code, type) => set({ code, type, peek: null }),
  close: () => set({ code: null, type: null }),
  peekAt: (code, type, anchor) => set({ peek: { code, type, anchor } }),
  closePeek: () => set({ peek: null }),
}));
