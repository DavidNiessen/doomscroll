import { describe, expect, it } from 'vitest';

import { cn } from './cn';

describe('cn', () => {
  it('lets later classes override conflicting defaults', () => {
    expect(cn('inline-flex size-10', 'hidden md:inline-flex')).toBe(
      'size-10 hidden md:inline-flex',
    );
  });

  it('keeps token colours and text sizes apart', () => {
    expect(cn('text-fg-muted text-sm')).toBe('text-fg-muted text-sm');
    expect(cn('bg-surface', 'bg-accent')).toBe('bg-accent');
  });

  it('drops falsy values', () => {
    expect(cn('a', false, undefined, 'b')).toBe('a b');
  });
});
