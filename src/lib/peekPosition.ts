/**
 * Letak kartu ringkas alat (EquipmentPeek) di layar — MURNI, supaya diuji.
 *
 * Kandidat berurutan: kanan alat, kiri alat, atas, bawah; masing-masing dijepit
 * ke layar. Dipilih yang pertama tidak menutupi panel HUD, atau yang paling
 * sedikit menutupinya.
 */
export type Rect = { l: number; t: number; r: number; b: number };

export const PEEK = { W: 264, H: 260, GAP: 24, EDGE: 12 } as const;

const overlap = (x: number, y: number, list: readonly Rect[]) =>
  list.reduce(
    (s, o) => s + Math.max(0, Math.min(x + PEEK.W, o.r) - Math.max(x, o.l)) * Math.max(0, Math.min(y + PEEK.H, o.b) - Math.max(y, o.t)),
    0,
  );

export function peekPosition(ax: number, ay: number, width: number, height: number, hud: readonly Rect[]): [number, number] {
  const { W, H, GAP, EDGE } = PEEK;
  const clampX = (x: number) => Math.min(Math.max(EDGE, x), width - W - EDGE);
  const clampY = (y: number) => Math.min(Math.max(EDGE, y), height - H - EDGE);
  const candidates: [number, number][] = [
    [clampX(ax + GAP), clampY(ay - H / 2)],
    [clampX(ax - GAP - W), clampY(ay - H / 2)],
    [clampX(ax - W / 2), clampY(ay - GAP - H)],
    [clampX(ax - W / 2), clampY(ay + GAP)],
  ];
  let best = candidates[0];
  let score = Infinity;
  for (const c of candidates) {
    const sc = overlap(c[0], c[1], hud);
    if (sc < score - 1) {
      score = sc;
      best = c;
    }
    if (sc === 0) break;
  }
  return best;
}
