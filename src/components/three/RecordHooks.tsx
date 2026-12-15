'use client';

import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { useYard } from '@/store/useYard';
import { useTraffic } from '@/store/useTraffic';
import { useDock } from '@/store/useDock';
import { useRsWorks } from '@/store/useRsWorks';
import { useEquipmentPanel } from '@/store/useEquipmentPanel';
import { warmupStats } from '@/lib/modelWarmup';
import { allTruckPoses, workPose } from './trafficRegistry';

/**
 * Kait perekaman video: HANYA aktif bila URL memuat `?record`. Membuka
 * kamera, kontrol orbit, dan store ke `window.__rec` supaya skrip perekam
 * (Chrome via CDP) bisa menggerakkan kamera frame demi frame dan memicu
 * putar ulang hari. Tanpa `?record` komponen ini tidak melakukan apa-apa.
 */
export function RecordHooks() {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const invalidate = useThree((s) => s.invalidate);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const setDpr = useThree((s) => s.setDpr);

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('record')) return;
    const w = window as unknown as { __rec?: unknown };
    w.__rec = { camera, controls, invalidate, gl, scene, setDpr, useYard, useTraffic, useDock, useRsWorks, useEquipmentPanel, warmupStats, allTruckPoses, workPose };
    return () => {
      delete w.__rec;
    };
  }, [camera, controls, invalidate, gl, scene, setDpr]);

  return null;
}
