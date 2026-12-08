/** Whether the platform uses ⌘ rather than Ctrl for shortcuts. */
export function isApple(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform) || navigator.userAgent.includes('Mac OS');
}

/** The modifier key label for shortcuts: ⌘ on Apple platforms, Ctrl elsewhere. */
export function modKey(): string {
  return isApple() ? '⌘' : 'Ctrl ';
}
