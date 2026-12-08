import { beforeEach, describe, expect, it } from 'vitest';

import { audioFeedId, isAttended, usePlayer } from './player';

beforeEach(() => {
  usePlayer.setState({ suspended: false, suspendedFor: [] });
});

describe('player suspension', () => {
  it('holds playback until every reason is lifted', () => {
    const { setSuspended } = usePlayer.getState();
    setSuspended('hidden', true);
    setSuspended('nudge', true);
    setSuspended('nudge', false);
    expect(usePlayer.getState().suspended).toBe(true);
    setSuspended('hidden', false);
    expect(usePlayer.getState().suspended).toBe(false);
  });

  it('counts a reason once', () => {
    const { setSuspended } = usePlayer.getState();
    setSuspended('nudge', true);
    setSuspended('nudge', true);
    setSuspended('nudge', false);
    expect(usePlayer.getState()).toMatchObject({ suspended: false, suspendedFor: [] });
  });
});

describe('focus and sound', () => {
  beforeEach(() => {
    usePlayer.setState({ focusedFeedId: 'a', audioLockId: null, muted: false, spotlight: false });
  });

  it('gives the sound to the focused feed unless it is locked', () => {
    const player = usePlayer.getState();
    expect(audioFeedId(usePlayer.getState())).toBe('a');
    player.toggleAudioLock();
    player.focus('b');
    expect(usePlayer.getState()).toMatchObject({ focusedFeedId: 'b', audioLockId: 'a' });
    expect(audioFeedId(usePlayer.getState())).toBe('a');
    expect(isAttended(usePlayer.getState(), 'a')).toBe(true);
    expect(isAttended(usePlayer.getState(), 'b')).toBe(true);
    expect(isAttended(usePlayer.getState(), 'c')).toBe(false);
  });

  it('unlocks when the focused feed is locked already', () => {
    const player = usePlayer.getState();
    player.toggleAudioLock();
    player.toggleAudioLock();
    expect(usePlayer.getState().audioLockId).toBeNull();
    player.lockAudio('b');
    player.toggleAudioLock();
    expect(usePlayer.getState().audioLockId).toBe('a');
  });

  it('listens to one feed, unmuted', () => {
    usePlayer.setState({ muted: true });
    usePlayer.getState().listen('c');
    expect(usePlayer.getState()).toMatchObject({
      focusedFeedId: 'c',
      audioLockId: 'c',
      muted: false,
    });
  });

  it('moves a lock along when a feed asks for the sound', () => {
    usePlayer.getState().hear('b');
    expect(usePlayer.getState()).toMatchObject({ focusedFeedId: 'b', audioLockId: null });
    usePlayer.getState().lockAudio('b');
    usePlayer.getState().hear('c');
    expect(usePlayer.getState()).toMatchObject({ focusedFeedId: 'c', audioLockId: 'c' });
  });

  it('hands the focus and the lock back after the viewer', () => {
    usePlayer.getState().lockAudio('b');
    const snapshot = usePlayer.getState().takeFocus('viewer');
    expect(audioFeedId(usePlayer.getState())).toBe('viewer');
    usePlayer.getState().restoreFocus('viewer', snapshot);
    expect(usePlayer.getState()).toMatchObject({ focusedFeedId: 'a', audioLockId: 'b' });
  });

  it('keeps a focus taken while the viewer was open', () => {
    const snapshot = usePlayer.getState().takeFocus('viewer');
    usePlayer.getState().focus('c');
    usePlayer.getState().restoreFocus('viewer', snapshot);
    expect(usePlayer.getState().focusedFeedId).toBe('c');
  });
});

describe('volume', () => {
  it('steps on a grid and stays within range', () => {
    usePlayer.setState({ volume: 0.83, muted: true });
    usePlayer.getState().stepVolume(0.1);
    expect(usePlayer.getState().volume).toBeCloseTo(0.95);
    expect(usePlayer.getState().muted).toBe(false);
    usePlayer.getState().stepVolume(0.1);
    expect(usePlayer.getState().volume).toBe(1);
    usePlayer.setState({ volume: 0.04 });
    usePlayer.getState().stepVolume(-0.1);
    expect(usePlayer.getState().volume).toBe(0);
  });
});
