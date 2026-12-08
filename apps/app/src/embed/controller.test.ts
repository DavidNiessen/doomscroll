import { type EmbedEvent, PLAYER_UNAVAILABLE } from '@doomscroll/embed-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EmbedController, type Player, PlayerState, TIME_INTERVAL_MS } from './controller';

/** A player whose controls are mocks; tests may replace what it reports. */
function fakePlayer(reports: Partial<Pick<Player, 'getCurrentTime' | 'getDuration'>> = {}) {
  let time = 0;
  const player = {
    playVideo: vi.fn(),
    pauseVideo: vi.fn(),
    seekTo: vi.fn((seconds: number) => {
      time = seconds;
    }),
    mute: vi.fn(),
    unMute: vi.fn(),
    setVolume: vi.fn(),
    setPlaybackRate: vi.fn(),
    getCurrentTime: reports.getCurrentTime ?? (() => time),
    getDuration: reports.getDuration ?? (() => 42),
  } satisfies Player;
  return {
    player,
    advance(seconds: number) {
      time += seconds;
    },
  };
}

function setup(muted = true) {
  const sent: EmbedEvent[] = [];
  const controller = new EmbedController((event) => sent.push(event), { muted });
  return { controller, sent };
}

describe('EmbedController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays silent until the app says hello, then reports ready', () => {
    const { controller, sent } = setup();
    const { player } = fakePlayer();
    controller.attach(player);
    controller.stateChange(PlayerState.buffering);
    expect(sent).toEqual([]);

    controller.command({ type: 'hello' });
    expect(sent).toEqual([
      { type: 'ready', duration: 42 },
      { type: 'state', state: 'buffering' },
    ]);
  });

  it('reports ready when the player becomes ready after hello', () => {
    const { controller, sent } = setup();
    controller.command({ type: 'hello' });
    expect(sent).toEqual([]);
    controller.attach(fakePlayer().player);
    expect(sent).toEqual([{ type: 'ready', duration: 42 }]);
  });

  it('answers every hello, so a reloaded app can catch up', () => {
    const { controller, sent } = setup();
    controller.attach(fakePlayer().player);
    controller.command({ type: 'hello' });
    controller.command({ type: 'hello' });
    expect(sent.filter((event) => event.type === 'ready')).toHaveLength(2);
  });

  it('applies what the app asked for before the player was ready', () => {
    const { controller } = setup(true);
    controller.command({ type: 'mute', muted: false });
    controller.command({ type: 'volume', volume: 0.5 });
    controller.command({ type: 'rate', rate: 1.5 });
    controller.command({ type: 'play' });

    const { player } = fakePlayer();
    controller.attach(player);
    expect(player.unMute).toHaveBeenCalled();
    expect(player.mute).not.toHaveBeenCalled();
    expect(player.setVolume).toHaveBeenCalledWith(50);
    expect(player.setPlaybackRate).toHaveBeenCalledWith(1.5);
    expect(player.playVideo).toHaveBeenCalled();
  });

  it('starts muted when the page was opened muted', () => {
    const { controller } = setup(true);
    const { player } = fakePlayer();
    controller.attach(player);
    expect(player.mute).toHaveBeenCalled();
    expect(player.playVideo).not.toHaveBeenCalled();
  });

  it('passes commands to a ready player', () => {
    const { controller } = setup();
    const { player } = fakePlayer();
    controller.attach(player);
    controller.command({ type: 'pause' });
    controller.command({ type: 'seek', seconds: -3 });
    controller.command({ type: 'volume', volume: 0.257 });
    expect(player.pauseVideo).toHaveBeenCalled();
    expect(player.seekTo).toHaveBeenCalledWith(0, true);
    expect(player.setVolume).toHaveBeenLastCalledWith(26);
  });

  it('reports the time a few times a second while playing, and stops when paused', () => {
    const { controller, sent } = setup();
    const fake = fakePlayer();
    controller.attach(fake.player);
    controller.command({ type: 'hello' });
    sent.length = 0;

    controller.stateChange(PlayerState.playing);
    fake.advance(1);
    vi.advanceTimersByTime(TIME_INTERVAL_MS);
    fake.advance(1);
    vi.advanceTimersByTime(TIME_INTERVAL_MS);
    expect(sent).toEqual([
      { type: 'state', state: 'playing' },
      { type: 'time', current: 0, duration: 42 },
      { type: 'time', current: 1, duration: 42 },
      { type: 'time', current: 2, duration: 42 },
    ]);

    controller.stateChange(PlayerState.paused);
    sent.length = 0;
    vi.advanceTimersByTime(TIME_INTERVAL_MS * 4);
    expect(sent).toEqual([]);
  });

  it('sends a state only when it changes', () => {
    const { controller, sent } = setup();
    controller.attach(fakePlayer().player);
    controller.command({ type: 'hello' });
    sent.length = 0;
    controller.stateChange(PlayerState.buffering);
    controller.stateChange(PlayerState.buffering);
    controller.stateChange(PlayerState.cued);
    expect(sent).toEqual([{ type: 'state', state: 'buffering' }]);
  });

  it('reports the end of a video unless it loops', () => {
    const { controller, sent } = setup();
    const { player } = fakePlayer();
    controller.attach(player);
    controller.command({ type: 'hello' });
    sent.length = 0;

    controller.stateChange(PlayerState.ended);
    expect(sent.at(-1)).toEqual({ type: 'state', state: 'ended' });

    controller.command({ type: 'loop', loop: true });
    player.playVideo.mockClear();
    sent.length = 0;
    controller.stateChange(PlayerState.playing);
    sent.length = 0;
    controller.stateChange(PlayerState.ended);
    expect(player.seekTo).toHaveBeenLastCalledWith(0, true);
    expect(player.playVideo).toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('holds an error until hello and repeats it to a later hello', () => {
    const { controller, sent } = setup();
    controller.fail(PLAYER_UNAVAILABLE);
    expect(sent).toEqual([]);
    controller.command({ type: 'hello' });
    controller.command({ type: 'hello' });
    expect(sent).toEqual([
      { type: 'error', code: PLAYER_UNAVAILABLE },
      { type: 'error', code: PLAYER_UNAVAILABLE },
    ]);
  });

  it('reports player errors at once and stops the clock', () => {
    const { controller, sent } = setup();
    controller.attach(fakePlayer().player);
    controller.command({ type: 'hello' });
    controller.stateChange(PlayerState.playing);
    controller.fail(150);
    sent.length = 0;
    vi.advanceTimersByTime(TIME_INTERVAL_MS * 4);
    expect(sent).toEqual([]);
  });

  it('never reports a duration or time YouTube does not know yet', () => {
    const { controller, sent } = setup();
    controller.attach(
      fakePlayer({ getDuration: () => Number.NaN, getCurrentTime: () => Number.NaN }).player,
    );
    controller.command({ type: 'hello' });
    controller.stateChange(PlayerState.playing);
    expect(sent).toContainEqual({ type: 'ready', duration: 0 });
    expect(sent).toContainEqual({ type: 'time', current: 0, duration: 0 });
  });
});
