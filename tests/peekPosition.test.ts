import { describe, expect, it } from 'vitest';
import { PEEK, peekPosition } from '@/lib/peekPosition';

const SCREEN = { w: 1440, h: 900 };

describe('peekPosition (kartu ringkas alat di samping alatnya)', () => {
  it('sits to the right of the equipment when there is room', () => {
    const [x, y] = peekPosition(400, 450, SCREEN.w, SCREEN.h, []);
    expect(x).toBe(400 + PEEK.GAP);
    expect(y).toBe(450 - PEEK.H / 2);
  });

  it('moves to the left when a HUD panel covers the right side', () => {
    const indicators = { l: 1100, t: 70, r: 1400, b: 500 };
    const [x] = peekPosition(1030, 250, SCREEN.w, SCREEN.h, [indicators]);
    expect(x + PEEK.W).toBeLessThanOrEqual(1030);
  });

  it('never leaves the screen', () => {
    const [x, y] = peekPosition(1430, 5, SCREEN.w, SCREEN.h, []);
    expect(x).toBeGreaterThanOrEqual(PEEK.EDGE);
    expect(x + PEEK.W).toBeLessThanOrEqual(SCREEN.w - PEEK.EDGE);
    expect(y).toBeGreaterThanOrEqual(PEEK.EDGE);
  });

  it('goes above the equipment when both sides are covered', () => {
    // Panel di kiri-bawah dan kanan-bawah, alat tepat di atasnya.
    const left = { l: 0, t: 730, r: 710, b: 900 };
    const right = { l: 730, t: 730, r: 1440, b: 900 };
    const [x, y] = peekPosition(720, 750, SCREEN.w, SCREEN.h, [left, right]);
    expect(y).toBe(750 - PEEK.GAP - PEEK.H);
    expect(x).toBe(720 - PEEK.W / 2);
  });
});
