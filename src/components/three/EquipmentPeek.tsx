'use client';

import { useRef } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { PeekCard } from '@/components/hud/equipment/PeekCard';
import { PEEK, peekPosition, type Rect } from '@/lib/peekPosition';
import { useEquipmentPanel } from '@/store/useEquipmentPanel';

const { W, H } = PEEK;

const tmp = new THREE.Vector3();
/**
 * Panel HUD yang tidak boleh ditutup kartu (bilah atas, dok, panel kiri/kanan,
 * peta mini): semua .hud-panel / .hud-glass kecuali kartu ini sendiri. Dibaca
 * dari DOM paling sering tiap 300 ms selama kartu terbuka.
 */
let obstacles: Rect[] = [];
let readAt = 0;
function hudRects(): Rect[] {
  const now = performance.now();
  if (now - readAt < 300) return obstacles;
  readAt = now;
  obstacles = [...document.querySelectorAll<HTMLElement>('.hud-panel, .hud-glass')]
    .filter((e) => !e.closest('[data-peek]') && e.offsetParent !== null)
    .map((e) => e.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom }));
  return obstacles;
}

/**
 * Kartu ringkas alat yang menempel di samping alat yang diklik (papan nama
 * lapangan atau crane STS). Posisinya dihitung tiap frame dari titik dunia
 * alat dan menghindari panel HUD (peekPosition). Garis tipis menunjuk dari
 * kartu ke alatnya.
 */
export function EquipmentPeek() {
  const peek = useEquipmentPanel((s) => s.peek);
  const lineRef = useRef<SVGLineElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  if (!peek) return null;
  const { anchor } = peek;

  // drei: kembalikan sudut kiri-atas kartu (tanpa `center`).
  const place = (el: THREE.Object3D, camera: THREE.Camera, size: { width: number; height: number }) => {
    tmp.setFromMatrixPosition(el.matrixWorld).project(camera);
    const ax = ((tmp.x + 1) / 2) * size.width;
    const ay = ((1 - tmp.y) / 2) * size.height;
    const [x, y] = peekPosition(ax, ay, size.width, size.height, hudRects());
    // Garis penunjuk: dari tepi kartu terdekat ke titik alat (koordinat kartu).
    const lx = ax - x;
    const ly = ay - y;
    const edgeX = lx > W ? W : lx < 0 ? 0 : lx;
    const edgeY = ly > H ? H - 8 : ly < 0 ? 8 : Math.min(Math.max(16, ly), H - 16);
    const behind = tmp.z > 1;
    lineRef.current?.setAttribute('x1', String(edgeX));
    lineRef.current?.setAttribute('y1', String(edgeY));
    lineRef.current?.setAttribute('x2', String(lx));
    lineRef.current?.setAttribute('y2', String(ly));
    dotRef.current?.setAttribute('cx', String(lx));
    dotRef.current?.setAttribute('cy', String(ly));
    lineRef.current?.setAttribute('visibility', behind ? 'hidden' : 'visible');
    dotRef.current?.setAttribute('visibility', behind ? 'hidden' : 'visible');
    return [x, y];
  };

  return (
    <Html position={[anchor.x, anchor.y, anchor.z]} calculatePosition={place} zIndexRange={[30, 20]}>
      <div className="pointer-events-auto relative" data-peek>
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden>
          <line ref={lineRef} stroke="rgba(252, 211, 77, 0.7)" strokeWidth={1.5} strokeDasharray="3 3" />
          <circle ref={dotRef} r={4} fill="rgba(252, 211, 77, 0.95)" stroke="rgba(2, 6, 23, 0.8)" strokeWidth={1.5} />
        </svg>
        <PeekCard key={peek.code} code={peek.code} type={peek.type} />
      </div>
    </Html>
  );
}
