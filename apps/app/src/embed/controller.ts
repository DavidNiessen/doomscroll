import type { EmbedCommand, EmbedEvent, EmbedPlayback } from '@doomscroll/embed-protocol';

/** The parts of the YouTube IFrame Player the page drives. */
export interface Player {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  mute(): void;
  unMute(): void;
  /** 0–100. */
  setVolume(volume: number): void;
  setPlaybackRate(rate: number): void;
  getCurrentTime(): number;
  getDuration(): number;
}

/** `YT.PlayerState`, as numbers so the API script need not be loaded. */
export const PlayerState = {
  unstarted: -1,
  ended: 0,
  playing: 1,
  paused: 2,
  buffering: 3,
  cued: 5,
} as const;

/** How often `time` is reported while playing. */
export const TIME_INTERVAL_MS = 250;

interface Desired {
  playing: boolean;
  muted: boolean;
  /** 0–1. */
  volume: number;
  rate: number;
  loop: boolean;
}

/**
 * Turns the app's commands into player calls and the player's callbacks
 * into events for the app.
 *
 * Nothing is sent before the app says `hello`: until then the page does
 * not know where to send it. Commands that arrive before the player is
 * ready are remembered as the state the app wants and applied once it is.
 */
export class EmbedController {
  private player: Player | null = null;
  private greeted = false;
  private desired: Desired;
  private playback: EmbedPlayback | null = null;
  /** The last error, repeated to an app that says hello after it. */
  private error: number | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly send: (event: EmbedEvent) => void,
    initial: { muted: boolean },
  ) {
    this.desired = { playing: false, muted: initial.muted, volume: 1, rate: 1, loop: false };
  }

  /** The player is ready to take calls. */
  attach(player: Player): void {
    this.player = player;
    this.apply();
    this.announce();
  }

  /** The player could not be created, or reported an error. */
  fail(code: number): void {
    this.error = code;
    this.stopTicker();
    if (this.greeted) this.send({ type: 'error', code });
  }

  command(command: EmbedCommand): void {
    switch (command.type) {
      case 'hello':
        this.greeted = true;
        this.announce();
        return;
      case 'play':
        this.desired.playing = true;
        this.player?.playVideo();
        return;
      case 'pause':
        this.desired.playing = false;
        this.player?.pauseVideo();
        return;
      case 'seek':
        this.player?.seekTo(Math.max(0, command.seconds), true);
        this.reportTime();
        return;
      case 'mute':
        this.desired.muted = command.muted;
        this.applyMuted();
        return;
      case 'volume':
        this.desired.volume = command.volume;
        this.player?.setVolume(Math.round(command.volume * 100));
        return;
      case 'rate':
        this.desired.rate = command.rate;
        this.player?.setPlaybackRate(command.rate);
        return;
      case 'loop':
        this.desired.loop = command.loop;
        return;
    }
  }

  /** `onStateChange` of the player. */
  stateChange(state: number): void {
    switch (state) {
      case PlayerState.playing:
        this.setPlayback('playing');
        this.startTicker();
        return;
      case PlayerState.paused:
        this.setPlayback('paused');
        this.stopTicker();
        this.reportTime();
        return;
      case PlayerState.buffering:
        this.setPlayback('buffering');
        return;
      case PlayerState.ended:
        this.stopTicker();
        if (this.desired.loop && this.player) {
          // YouTube has no loop for a single video; start it over instead.
          this.player.seekTo(0, true);
          this.player.playVideo();
          return;
        }
        this.reportTime();
        this.setPlayback('ended');
        return;
      default:
        // Unstarted and cued say nothing the app needs.
        return;
    }
  }

  dispose(): void {
    this.stopTicker();
  }

  private apply(): void {
    const player = this.player;
    if (!player) return;
    this.applyMuted();
    player.setVolume(Math.round(this.desired.volume * 100));
    player.setPlaybackRate(this.desired.rate);
    if (this.desired.playing) player.playVideo();
  }

  private applyMuted(): void {
    if (this.desired.muted) this.player?.mute();
    else this.player?.unMute();
  }

  /** Tells a greeted app what it may have missed. */
  private announce(): void {
    if (!this.greeted) return;
    if (this.error !== null) {
      this.send({ type: 'error', code: this.error });
      return;
    }
    if (!this.player) return;
    this.send({ type: 'ready', duration: this.duration() });
    if (this.playback) this.send({ type: 'state', state: this.playback });
  }

  private setPlayback(state: EmbedPlayback): void {
    if (state === this.playback) return;
    this.playback = state;
    if (this.greeted) this.send({ type: 'state', state });
  }

  private duration(): number {
    const duration = this.player?.getDuration() ?? 0;
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  }

  private reportTime(): void {
    if (!this.greeted || !this.player) return;
    const current = this.player.getCurrentTime();
    this.send({
      type: 'time',
      current: Number.isFinite(current) ? Math.max(0, current) : 0,
      duration: this.duration(),
    });
  }

  private startTicker(): void {
    if (this.ticker !== null) return;
    this.reportTime();
    this.ticker = setInterval(() => {
      this.reportTime();
    }, TIME_INTERVAL_MS);
  }

  private stopTicker(): void {
    if (this.ticker === null) return;
    clearInterval(this.ticker);
    this.ticker = null;
  }
}
