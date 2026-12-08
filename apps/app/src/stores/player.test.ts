import { beforeEach, describe, expect, it } from 'vitest';

import { usePlayer } from './player';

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
