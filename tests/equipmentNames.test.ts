import { describe, expect, it } from 'vitest';
import { applyAreaCodes, equipmentLabels, equipmentName, hasEquipmentCode, type EquipmentLabel } from '../src/lib/equipmentNames';
import type { LayoutEquipment } from '../src/lib/layout';

const items: LayoutEquipment[] = [
  { id: 'l1', kind: 'lamp', x: 0, z: 0, ry: 0 },
  { id: 'r1', kind: 'rtgDetail2', x: 10, z: 20, ry: 0 },
  { id: 'r2', kind: 'rtgAsset', x: 30, z: 20, ry: 0, code: 'RTG-B1' },
  { id: 'r3', kind: 'rtg', x: 50, z: 20, ry: 0 },
  { id: 's1', kind: 'sts', x: 0, z: 90, ry: 0 },
  { id: 'rs', kind: 'reachStacker', x: 5, z: 5, ry: 0 },
  { id: 'pk', kind: 'parking', x: -40, z: 50, ry: 0, parking: { vehicle: 'reachStacker', bays: 4 } },
  { id: 'g1', kind: 'gate', x: 0, z: 0, ry: 0 },
];

describe('nama alat', () => {
  it('kode isian dipakai; kosong = urut per jenis (semua RTG satu urutan)', () => {
    expect(equipmentName(items, 'r1')).toBe('RTG01');
    expect(equipmentName(items, 'r2')).toBe('RTG-B1');
    expect(equipmentName(items, 'r3')).toBe('RTG03');
    expect(equipmentName(items, 's1')).toBe('STS01');
    expect(equipmentName(items, 'l1')).toBe('');
  });

  it('label untuk alat saja — bukan lampu, gate, atau area parkir', () => {
    const l = equipmentLabels(items);
    expect(l.map((x) => [x.key, x.name, x.group])).toEqual([
      ['r1', 'RTG01', 'rtg'],
      ['r2', 'RTG-B1', 'rtg'],
      ['r3', 'RTG03', 'rtg'],
      ['s1', 'STS01', 'other'],
      ['rs', 'RS01', 'rs'],
    ]);
    // Label di atas alatnya: STS jauh lebih tinggi dari RTG.
    expect(l.find((x) => x.key === 's1')!.y).toBeGreaterThan(l.find((x) => x.key === 'r1')!.y);
  });

  it('isian kode tersedia untuk alat, tidak untuk lampu/gate/gudang', () => {
    expect(hasEquipmentCode('rtgDetail')).toBe(true);
    expect(hasEquipmentCode('reachStacker')).toBe(true);
    expect(hasEquipmentCode('lamp')).toBe(false);
    expect(hasEquipmentCode('warehouse')).toBe(false);
  });
});

describe('applyAreaCodes (CORE_ASSIGNED_RTG_AREA → kode RTG di 3D)', () => {
  // Blok 5A: 20 slot × 6 row, tanpa rotasi, sudut di (0, 0). Panjang 128 m, lebar 17,4 m.
  const blocks = [
    { id: '5A', originX: 0, originZ: 0, slots: 20, rows: 6, rot: 0 },
    { id: '4A', originX: 0, originZ: 60, slots: 20, rows: 6, rot: 0 },
  ];
  const rtg = (key: string, x: number, z: number): EquipmentLabel => ({ key, name: key.toUpperCase(), type: 'RTG', group: 'rtg', x, y: 20, z });

  it('names the RTG standing on a block after the block assignment', () => {
    const out = applyAreaCodes([rtg('a', 40, 11)], blocks, [{ code: 'RTG22', block: '5A', from: 1, to: 19 }]);
    expect(out[0]).toMatchObject({ name: 'RTG22', assigned: true, area: '5A · slot 1–19' });
  });

  it('pairs several RTGs on one block with the areas in slot order', () => {
    const out = applyAreaCodes([rtg('b', 100, 11), rtg('a', 20, 11)], blocks, [
      { code: 'RTG29', block: '5A', from: 31, to: 53 },
      { code: 'RTG30', block: '5A', from: 1, to: 29 },
    ]);
    expect(out.map((l) => l.name)).toEqual(['RTG29', 'RTG30']);
  });

  it('keeps an RTG on an unassigned block but marks it unassigned', () => {
    const out = applyAreaCodes([rtg('a', 40, 71)], blocks, [{ code: 'RTG22', block: '5A', from: 1, to: 19 }]);
    expect(out[0]).toMatchObject({ name: 'A', assigned: false });
  });

  it('ignores reach-stacker areas when naming RTGs, and leaves other equipment alone', () => {
    const truck: EquipmentLabel = { key: 't', name: 'TRK01', type: 'Truck', group: 'other', x: 40, y: 3, z: 11 };
    const out = applyAreaCodes([rtg('a', 40, 11), truck], blocks, [{ code: 'RS01', block: '5A', from: 1, to: 23 }]);
    expect(out[0]).toMatchObject({ name: 'A', assigned: false });
    expect(out[1]).toEqual(truck);
  });

  it('marks a reach stacker whose code has an area as assigned', () => {
    const rs: EquipmentLabel = { key: 'rs', name: 'RS01', type: 'Reach stacker', group: 'rs', x: 500, y: 8, z: 500 };
    expect(applyAreaCodes([rs], blocks, [{ code: 'RS01', block: '5A', from: 1, to: 23 }])[0]).toMatchObject({ assigned: true, area: '5A · slot 1–23' });
  });
});
