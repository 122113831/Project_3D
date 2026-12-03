import * as THREE from 'three';

/**
 * "Lubang" di sebuah material: fragmen di dalam salah satu kotak (koordinat
 * DUNIA) dibuang di shader. Dipakai untuk membuka palka — tutup palka di
 * lambung dan air di dalam palka hilang — tanpa bidang potong global (yang
 * hanya bisa satu kotak per material).
 *
 * Kotak diatur lewat uniform, jadi membuka/menutup palka tidak mengompilasi
 * ulang shader. Maksimal MAX_HOLES kotak per material.
 */
export const MAX_HOLES = 16;
export type HoleBox = { min: [number, number, number]; max: [number, number, number] };

type Holes = { min: { value: THREE.Vector3[] }; max: { value: THREE.Vector3[] }; count: { value: number } };
const registry = new WeakMap<THREE.Material, Holes>();

export function withHoles(material: THREE.Material): Holes {
  const hit = registry.get(material);
  if (hit) return hit;
  const holes: Holes = {
    min: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector3()) },
    max: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector3()) },
    count: { value: 0 },
  };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.uniforms.holeMin = holes.min;
    shader.uniforms.holeMax = holes.max;
    shader.uniforms.holeCount = holes.count;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHoleWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHoleWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vHoleWorld;\nuniform vec3 holeMin[${MAX_HOLES}];\nuniform vec3 holeMax[${MAX_HOLES}];\nuniform int holeCount;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        for (int i = 0; i < ${MAX_HOLES}; i++) {
          if (i >= holeCount) break;
          if (all(greaterThan(vHoleWorld, holeMin[i])) && all(lessThan(vHoleWorld, holeMax[i]))) discard;
        }`,
      );
  };
  const prevKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|holes${MAX_HOLES}`;
  material.needsUpdate = true;
  registry.set(material, holes);
  return holes;
}

/** Ganti daftar kotak lubang sebuah material (tanpa kompilasi ulang). */
export function setHoles(material: THREE.Material, boxes: readonly HoleBox[]) {
  const h = withHoles(material);
  const n = Math.min(MAX_HOLES, boxes.length);
  for (let i = 0; i < n; i++) {
    h.min.value[i].fromArray(boxes[i].min);
    h.max.value[i].fromArray(boxes[i].max);
  }
  h.count.value = n;
}
