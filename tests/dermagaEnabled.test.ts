import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/depot', () => ({ borrowConnection: vi.fn() }));
const { dermagaEnabled } = await import('@/dermaga/server/read');

describe('dermagaEnabled', () => {
  it('is on for a terminal with the flag set', () => {
    expect(dermagaEnabled({ SITE_TYPE: 'terminal', DERMAGA_ENABLED: 'true' } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });

  it('stays off for a depot even when the flag is left on', () => {
    expect(dermagaEnabled({ SITE_TYPE: 'depot', DERMAGA_ENABLED: 'true' } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });

  it('is off when the flag is not "true"', () => {
    expect(dermagaEnabled({ SITE_TYPE: 'terminal', DERMAGA_ENABLED: 'false' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(dermagaEnabled({ SITE_TYPE: 'terminal' } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});
