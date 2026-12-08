import { describe, expect, it } from 'vitest';

import { CHANNEL, embedUrl, isVideoId, parseCommand, parseEvent, VERSION, wrap } from './index';

describe('embed protocol', () => {
  it('round-trips commands and events', () => {
    expect(parseCommand(wrap({ type: 'seek', seconds: 3 }))).toEqual({ type: 'seek', seconds: 3 });
    expect(parseCommand(wrap({ type: 'hello' }))).toEqual({ type: 'hello' });
    expect(parseEvent(wrap({ type: 'time', current: 1, duration: 9 }))).toEqual({
      type: 'time',
      current: 1,
      duration: 9,
    });
    expect(parseEvent(wrap({ type: 'state', state: 'ended' }))).toEqual({
      type: 'state',
      state: 'ended',
    });
  });

  it('ignores foreign or malformed messages', () => {
    expect(parseEvent({ event: 'onReady' })).toBeNull();
    expect(
      parseEvent({ channel: CHANNEL, version: VERSION + 1, message: { type: 'ready' } }),
    ).toBeNull();
    expect(parseEvent(wrap({ type: 'ready', duration: Number.NaN }))).toBeNull();
    expect(
      parseEvent({ channel: CHANNEL, version: VERSION, message: { type: 'state', state: 'x' } }),
    ).toBeNull();
    expect(
      parseCommand({ channel: CHANNEL, version: VERSION, message: { type: 'eval' } }),
    ).toBeNull();
    expect(
      parseCommand({ channel: CHANNEL, version: VERSION, message: { type: 'rate', rate: 0 } }),
    ).toBeNull();
    expect(parseCommand(null)).toBeNull();
  });

  it('clamps the volume', () => {
    expect(
      parseCommand({ channel: CHANNEL, version: VERSION, message: { type: 'volume', volume: 4 } }),
    ).toEqual({
      type: 'volume',
      volume: 1,
    });
  });

  it('validates video ids and builds embed URLs', () => {
    expect(isVideoId('dQw4w9WgXcQ')).toBe(true);
    expect(isVideoId('../../evil')).toBe(false);
    expect(embedUrl('https://example.org/embed/', { videoId: 'dQw4w9WgXcQ', muted: true })).toBe(
      'https://example.org/embed/?v=dQw4w9WgXcQ&muted=1',
    );
  });
});
