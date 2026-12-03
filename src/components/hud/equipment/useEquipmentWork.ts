'use client';

import { useEffect, useState } from 'react';
import type { EquipmentWork } from '@/lib/equipmentWork';

/**
 * Detail kerja satu alat dari /api/yard/equipment, dengan cache singkat per
 * kode: kartu ringkas (EquipmentPeek) dan panel lengkap (EquipmentWorkCard)
 * memakai data yang sama, jadi tombol Details tidak menunggu lagi.
 * `version` naik = muat ulang (tombol refresh).
 */
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; work: EquipmentWork }>();

export function useEquipmentWork(code: string, version = 0) {
  const key = `${code}:${version}`;
  const [state, setState] = useState<{ key: string; work?: EquipmentWork; error?: string } | null>(null);

  useEffect(() => {
    const hit = cache.get(code);
    if (hit && Date.now() - hit.at < CACHE_MS && version === 0) {
      setState({ key, work: hit.work });
      return;
    }
    let alive = true;
    fetch(`/api/yard/equipment?code=${encodeURIComponent(code)}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.ok) {
          cache.set(code, { at: Date.now(), work: j as EquipmentWork });
          setState({ key, work: j as EquipmentWork });
        } else setState({ key, error: j?.error || `Failed (HTTP ${r.status}).` });
      })
      .catch((e) => alive && setState({ key, error: String(e) }));
    return () => {
      alive = false;
    };
  }, [code, key, version]);

  // Data alat yang sama tetap ditampilkan selama muat ulang (refresh).
  const current = state?.key === key ? state : state?.key.startsWith(`${code}:`) ? state : null;
  return { current, loading: state?.key !== key, work: current?.work, error: current?.error };
}
