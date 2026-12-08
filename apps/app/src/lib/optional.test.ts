import { describe, expect, it } from 'vitest';

import { withOptional } from './optional';

interface Bounds {
  name: string;
  min?: number;
}

describe('withOptional', () => {
  it('sets the key', () => {
    const bounds: Bounds = { name: 'a' };
    expect(withOptional(bounds, 'min', 5)).toEqual({ name: 'a', min: 5 });
  });

  it('leaves the key out instead of storing undefined', () => {
    const next = withOptional<Bounds, 'min'>({ name: 'a', min: 5 }, 'min', undefined);
    expect(next).toEqual({ name: 'a' });
    expect('min' in next).toBe(false);
  });

  it('does not change the original', () => {
    const bounds: Bounds = { name: 'a', min: 5 };
    withOptional(bounds, 'min', 7);
    expect(bounds.min).toBe(5);
  });
});
