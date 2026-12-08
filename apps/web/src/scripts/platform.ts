import type { Platform } from '../release';

export type VisitorPlatform = Platform | 'ios';

export const PLATFORM_NAMES: Record<VisitorPlatform, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  android: 'Android',
  ios: 'iOS',
};

/**
 * The visitor's operating system, from what the browser says about it.
 * `hint` is `navigator.userAgentData.platform` where browsers offer it.
 */
export function detectPlatform(userAgent: string, hint?: string): VisitorPlatform | null {
  const value = `${hint ?? ''} ${userAgent}`.toLowerCase();
  // Before macOS and Linux: iPads claim to be Macs, Android is Linux.
  if (/iphone|ipad|ipod/.test(value)) return 'ios';
  if (value.includes('android')) return 'android';
  if (/mac ?os|macintosh/.test(value)) return 'macos';
  if (/windows|win32|win64/.test(value)) return 'windows';
  if (/linux|x11|cros/.test(value)) return 'linux';
  return null;
}
