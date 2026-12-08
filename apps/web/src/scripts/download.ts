/**
 * Turns the generic "Download" button into one for the visitor's system,
 * when the latest release has a build for it.
 */
import { detectPlatform, PLATFORM_NAMES } from './platform';

interface NavigatorWithHints extends Navigator {
  userAgentData?: { platform?: string };
}

export function upgradeDownloadButtons(): void {
  const nav = navigator as NavigatorWithHints;
  const platform = detectPlatform(nav.userAgent, nav.userAgentData?.platform);
  if (!platform) return;

  for (const button of document.querySelectorAll<HTMLAnchorElement>('[data-download-button]')) {
    const files = JSON.parse(button.dataset.files ?? '{}') as Partial<Record<string, string>>;
    const url = files[platform];
    const label = button.querySelector('[data-label]');
    if (!url || !label) continue;
    button.href = url;
    label.textContent = `Download for ${PLATFORM_NAMES[platform]}`;
  }
}
