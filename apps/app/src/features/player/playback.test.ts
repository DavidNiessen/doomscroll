import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { usePlayer } from '@/stores/player';

import { formatRate, stepRate, usePlaybackOptions } from './playback';

describe('stepRate', () => {
  it('moves to the neighbouring speed', () => {
    expect(stepRate(1, 1)).toBe(1.25);
    expect(stepRate(1, -1)).toBe(0.75);
  });

  it('stops at the slowest and fastest speed', () => {
    expect(stepRate(2, 1)).toBe(2);
    expect(stepRate(0.25, -1)).toBe(0.25);
  });

  it('finds its way from a speed between the steps', () => {
    expect(stepRate(1.1, 1)).toBe(1.25);
    expect(stepRate(1.1, -1)).toBe(1);
    expect(stepRate(3, -1)).toBe(2);
  });
});

describe('formatRate', () => {
  it('formats in the reader’s language', () => {
    expect(formatRate(1.25, 'en')).toBe('1.25×');
    expect(formatRate(1.5, 'de')).toBe('1,5×');
    expect(formatRate(2, 'en')).toBe('2×');
  });
});

describe('usePlaybackOptions', () => {
  beforeEach(() => {
    usePlayer.setState({ rates: {}, loops: {} });
  });

  it('starts from the defaults and keeps the session’s choices', () => {
    const { result } = renderHook(() => usePlaybackOptions('a', { rate: 1, loop: true }));
    expect(result.current).toMatchObject({ rate: 1, loop: true });
    act(() => {
      expect(result.current.stepRate(1)).toBe(1.25);
      expect(result.current.toggleLoop()).toBe(false);
    });
    expect(result.current).toMatchObject({ rate: 1.25, loop: false });
  });

  it('keeps feeds apart', () => {
    const { result } = renderHook(() => ({
      a: usePlaybackOptions('a', { rate: 1, loop: true }),
      b: usePlaybackOptions('b', { rate: 1, loop: true }),
    }));
    act(() => {
      result.current.a.setRate(2);
    });
    expect(result.current.a.rate).toBe(2);
    expect(result.current.b.rate).toBe(1);
  });

  it('drops a choice when the default it replaced changes', () => {
    const { result, rerender } = renderHook(
      ({ rate }: { rate: number }) => usePlaybackOptions('a', { rate, loop: false }),
      { initialProps: { rate: 1 } },
    );
    act(() => {
      result.current.setRate(0.5);
    });
    expect(result.current.rate).toBe(0.5);
    rerender({ rate: 1.5 });
    expect(result.current.rate).toBe(1.5);
  });
});
