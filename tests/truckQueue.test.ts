import { describe, expect, it } from 'vitest';
import { makeRoute } from '@/lib/roadGraph';
import { QUEUE_GAP, routeGap, straightGap, TRUCK_FRONT, TRUCK_REAR } from '@/lib/truckQueue';

// Truk menghadap +X punya ry = 0; badan menjulur ke -X.
const straight = makeRoute([{ x: 0, z: 0 }, { x: 100, z: 0 }]);

describe('routeGap (antre di belakang badan truk, bukan titik posenya)', () => {
  it('stops QUEUE_GAP behind the tail of a truck standing on the route', () => {
    const tailX = 50 - TRUCK_REAR;
    const gap = routeGap(straight, 0, { x: 50, z: 0, ry: 0 }, 60);
    // Bumper depan (pose + TRUCK_FRONT) berhenti di ekor − celah.
    expect(gap).toBeCloseTo(tailX - QUEUE_GAP - TRUCK_FRONT, 0);
  });

  it('sees a truck standing across the route after a bend (the old same-heading rule missed it)', () => {
    const bend = makeRoute([{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: -40 }]);
    // Truk berhenti di ruas kedua, menghadap -Z (ry = π/2).
    const gap = routeGap(bend, 0, { x: 20, z: -30, ry: Math.PI / 2 }, 60);
    // 20 m ke tikungan, lalu turun sampai ekornya (z = −30 + TRUCK_REAR) − celah.
    expect(gap).not.toBeNull();
    expect(Math.abs(gap! - (20 + (30 - TRUCK_REAR - QUEUE_GAP) - TRUCK_FRONT))).toBeLessThan(2);
  });

  it('ignores trucks on the other lane and beyond the end of the route', () => {
    expect(routeGap(straight, 0, { x: 40, z: 7, ry: Math.PI }, 60)).toBeNull();
    const short = makeRoute([{ x: 0, z: 0 }, { x: 20, z: 0 }]);
    expect(routeGap(short, 0, { x: 60, z: 0, ry: 0 }, 60)).toBeNull();
  });

  it('returns 0 when already touching', () => {
    expect(routeGap(straight, 0, { x: 15, z: 0, ry: 0 }, 60)).toBe(0);
  });
});

describe('straightGap (antre berhenti sebelum tikungan)', () => {
  it('backs the stop off to before a bend so the waiting truck stands straight', () => {
    // Lurus 40 m ke +X lalu belok ke -Z.
    const r = makeRoute([{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: -40 }]);
    // Antrean berakhir 8 m setelah tikungan: berhenti mundur ke bagian lurus.
    const g = straightGap(r, 0, 48);
    expect(g).toBeLessThanOrEqual(38);
    expect(g).toBeGreaterThan(25);
  });

  it('keeps the gap on a straight route', () => {
    expect(straightGap(straight, 0, 30)).toBe(30);
  });
});
