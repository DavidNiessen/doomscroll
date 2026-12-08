import { describe, expect, it } from 'vitest';

describe('harden', () => {
  it('freezes Object.prototype', async () => {
    await import('./harden');
    expect(Object.isFrozen(Object.prototype)).toBe(true);
    expect(() => {
      // Prototype pollution attempts fail loudly in strict mode.
      (Object.prototype as Record<string, unknown>).polluted = true;
    }).toThrow(TypeError);
  });
});
