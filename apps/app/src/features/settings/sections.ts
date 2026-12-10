export const SETTINGS_SECTIONS = [
  'appearance',
  'playback',
  'shortcuts',
  'feeds',
  'filters',
  'accounts',
  'wellbeing',
  'privacy',
  'storage',
  'about',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export function isSettingsSection(value: string): value is SettingsSection {
  return (SETTINGS_SECTIONS as readonly string[]).includes(value);
}
