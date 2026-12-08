/**
 * The short notice over a feed after a keyboard command whose effect is
 * not visible otherwise: the volume, the speed, repeat, the sound lock.
 */
import { create } from 'zustand';

import type { en } from '@/locales/en';

export type OsdKey = keyof typeof en.osd;

export type OsdIcon =
  | 'volume'
  | 'muted'
  | 'speed'
  | 'repeat'
  | 'lock'
  | 'unlock'
  | 'listen'
  | 'spotlight'
  | 'pause'
  | 'play';

export interface OsdMessage {
  /** The feed (or the viewer) it shows over. */
  target: string;
  icon: OsdIcon;
  text: OsdKey;
  /** The notice's placeholders: the volume in percent, the formatted speed. */
  values?: { value?: number; rate?: string };
  /** Tells repeated, equal notices apart, so each one shows anew. */
  serial: number;
}

interface OsdState {
  message: OsdMessage | null;
  show: (message: Omit<OsdMessage, 'serial'>) => void;
  clear: (serial: number) => void;
}

let serial = 0;

export const useOsd = create<OsdState>()((set) => ({
  message: null,
  show: (message) => {
    serial += 1;
    set({ message: { ...message, serial } });
  },
  clear: (done) => {
    set((state) => (state.message?.serial === done ? { message: null } : state));
  },
}));
