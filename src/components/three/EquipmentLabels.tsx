'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { generateEquipment } from '@/lib/equipment';
import { applyAreaCodes, equipmentLabels, type AreaAssignment, type EquipmentLabel } from '@/lib/equipmentNames';
import { useEditor } from '@/store/useEditor';
import { useEquipmentPanel } from '@/store/useEquipmentPanel';
import { useRsWorks } from '@/store/useRsWorks';
import { useTraffic } from '@/store/useTraffic';
import { useYard } from '@/store/useYard';
import { useYardView } from '@/store/useYardView';
import { workPose } from './trafficRegistry';
import { EquipmentStatusBadge } from '@/components/hud/EquipmentStatusBadge';

/**
 * Papan nama di atas tiap alat: kode alatnya (RS01, RTG02, …) dan jenisnya.
 *
 * Satu elemen DOM per alat — paling banyak beberapa puluh — dan ukurannya
 * tetap di layar seperti papan kapasitas blok. Alat yang sedang bekerja
 * (RTG berjalan, RS keluar dari parkir) diikuti tiap frame lewat pose di
 * trafficRegistry, jadi papannya ikut bergerak tanpa me-render ulang React.
 *
 * Kode alat mengikuti tabel penugasan (CORE_ASSIGNED_RTG_AREA, lewat
 * /api/yard/equipment?areas=1): RTG di blok 5A bernama kode yang ditugaskan
 * ke 5A. Alat tanpa penugasan tampil redup. Di depo daftar area kosong.
 */
export function EquipmentLabels() {
  const data = useYardView();
  const enabled = useYard((s) => s.options.equipLabels);
  const layoutEquipment = useEditor((s) => s.layout?.equipment);
  const [areas, setAreas] = useState<AreaAssignment[]>([]);
  const site = data?.meta.site?.type;
  useEffect(() => {
    if (!enabled || site !== 'terminal') return;
    let alive = true;
    fetch('/api/yard/equipment?areas=1', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then((j) => alive && Array.isArray(j) && setAreas(j as AreaAssignment[]))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [enabled, site]);

  const labels = useMemo(() => {
    if (!data) return [];
    const items =
      layoutEquipment ?? generateEquipment(data.blocks, data.meta.extentX ?? 0, data.meta.extentZ ?? 0);
    return applyAreaCodes(equipmentLabels(items), data.blocks, areas);
  }, [data, layoutEquipment, areas]);

  if (!enabled || labels.length === 0) return null;
  return (
    <>
      {labels.map((l) => (
        <Label key={l.key} label={l} />
      ))}
    </>
  );
}

function Label({ label }: { label: EquipmentLabel }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    let x = label.x;
    let z = label.z;
    if (label.group === 'rs') {
      // RS yang bekerja: ikuti posisinya di lintasan.
      const job = Object.values(useRsWorks.getState().jobs).find((j) => j.unitKey === label.key);
      const p = job ? workPose(job.id) : null;
      if (p) {
        x = p.x;
        z = p.z;
      }
    } else if (label.group === 'rtg') {
      const { rtgJobs, rtgPark } = useTraffic.getState();
      const job = Object.values(rtgJobs).find((j) => j.rtgId === label.key && j.stage === 'working');
      const p = job ? workPose(job.id) : null;
      // RTG hanya berjalan di relnya (sumbu X); Z tetap di sumbu portal.
      x = p ? p.x : (rtgPark[label.key] ?? label.x);
    }
    if (g.position.x !== x || g.position.z !== z) g.position.set(x, label.y, z);
  });
  return (
    <group ref={ref} position={[label.x, label.y, label.z]}>
      <Html center zIndexRange={[4, 0]}>
        {/* Klik papan nama = kartu ringkas alat di sampingnya (EquipmentPeek),
            detail lengkap di kiri lewat Details. Elemen DOM, jadi tidak ikut raycast kanvas
            dan tidak bentrok dengan klik kontainer. */}
        <button
          type="button"
          onClick={() => {
            // Kartu ringkas di samping alat; detail lengkap lewat tombol Details.
            const p = ref.current?.position;
            useEquipmentPanel.getState().peekAt(label.name, label.type, { x: p?.x ?? label.x, y: label.y - 4, z: p?.z ?? label.z });
          }}
          title={`${label.name}: plan vs done${label.area ? ` · assigned ${label.area}` : label.assigned === false ? ' · no assignment in CORE_ASSIGNED_RTG_AREA' : ''}`}
          className={`pointer-events-auto flex cursor-pointer select-none items-center gap-1 whitespace-nowrap rounded-md border bg-slate-950/80 px-1.5 py-0.5 text-[11px] leading-none text-slate-100 shadow-lg hover:border-amber-300 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-amber-300 ${
            label.assigned === false ? 'border-white/15 opacity-60' : 'border-amber-300/40'
          }`}
        >
          {/* Titik hijau = ditugaskan (CORE_ASSIGNED_RTG_AREA), abu = tanpa penugasan. */}
          <span className={`h-1.5 w-1.5 rounded-full ${label.assigned === true ? 'bg-emerald-400' : label.assigned === false ? 'bg-slate-500' : 'bg-amber-400'}`} />
          <span className="font-bold tracking-wide">{label.name}</span>
          <span className="text-[10px] text-slate-400">{label.type}</span>
          {/* Status dari pesan TOS (login / standby / logout), bila pernah dikirim. */}
          <EquipmentStatusBadge code={label.name} />
        </button>
      </Html>
    </group>
  );
}
