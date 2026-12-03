'use client';

import { useState } from 'react';
import { PITCH } from '@/lib/constants';
import { useEditor } from '@/store/useEditor';
import { useYardView } from '@/store/useYardView';
import { yardBounds } from '../lib/layout';
import { generateRoadTiles } from '../lib/roadTiles';
import { useDermaga } from '../store/useDermaga';

const isGenerated = (id: string) => id.startsWith('dermaga-road-') || id.startsWith('dermaga-gate-');

/**
 * Tombol di editor: buat (atau buat ulang) jalan terminal sebagai ASET EDITOR —
 * ubin jalan gate ─ blok ─ dermaga dan satu gate — lalu masukkan ke tata letak
 * yang sedang disunting. Bisa diurungkan (Undo editor) dan diubah per ubin.
 * PERHATIAN: editor menyimpan tiap perubahan otomatis ke tata letak bersama
 * di DB (LayoutSync) — tombol ini meminta konfirmasi dulu. Hanya tampil saat
 * dermaga aktif.
 */
export function RoadGenerator() {
  const open = useEditor((s) => s.open);
  const layout = useEditor((s) => s.layout);
  const geom = useDermaga((s) => s.quayGeom);
  const yard = useYardView();
  const [msg, setMsg] = useState<string | null>(null);
  if (!open || !layout || !geom || !yard) return null;
  const existing = layout.roads.filter((r) => isGenerated(r.id)).length;

  const run = () => {
    if (!window.confirm('Add terminal road tiles and a gate to the shared layout? The editor saves it to the database automatically (Undo is available).')) return;
    const b = yardBounds(yard.blocks, PITCH);
    if (!b) return;
    const plan = generateRoadTiles(yard.blocks, b, geom.q, geom.x0, geom.x1);
    const next = {
      ...layout,
      roads: [...layout.roads.filter((r) => !isGenerated(r.id)), ...plan.roads],
      equipment: [...layout.equipment.filter((e) => !isGenerated(e.id)), ...plan.equipment],
    };
    const err = useEditor.getState().importLayout(JSON.stringify(next));
    setMsg(
      err ??
        `${plan.roads.length} road tiles + 1 gate added to the shared layout (saved automatically). Edit them like any tile; Undo removes them.` +
          (plan.skipped.length ? ` Not connected (too close to another junction): ${plan.skipped.join(', ')}.` : ''),
    );
  };

  return (
    <div // Kiri atas, di bawah kartu judul: kolom kiri kosong saat Sunting, jadi
      // tidak menutupi palet aset (bawah) maupun panel properti (kanan).
      className="hud-glass pointer-events-auto fixed left-3 top-[72px] z-40 flex w-[300px] items-center gap-2.5 px-3 py-2 text-[12px] text-slate-200">
      <div className="min-w-0 flex-1 leading-snug">
        <div className="font-semibold text-slate-50">Terminal roads</div>
        <div className="text-[11px] text-slate-400">
          {msg ?? (existing ? `${existing} generated tiles in the layout.` : 'Gate in/out → block aisles → quay (one way, end to end), as editor road tiles.')}
        </div>
      </div>
      <button
        type="button"
        onClick={run}
        className="shrink-0 rounded-lg border border-sky-300/50 bg-sky-400/15 px-3 py-1.5 font-semibold text-sky-100 hover:border-sky-300 hover:bg-sky-400/25"
      >
        {existing ? 'Regenerate' : 'Generate terminal roads'}
      </button>
    </div>
  );
}
