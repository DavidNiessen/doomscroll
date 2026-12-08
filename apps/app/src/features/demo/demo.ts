/**
 * The website demo: the real UI with the in-browser mock backend and its
 * sample videos, built with `vite build --mode demo` (see `.env.demo`).
 */
export const IS_DEMO = import.meta.env.VITE_DEMO === 'true';

/**
 * The landing page's download section. The demo is served from the
 * website, one folder below the landing page, so a relative link keeps
 * the reader on whichever copy of the site they are on.
 */
export const DOWNLOAD_URL = `${import.meta.env.BASE_URL}../#download`;

const DISMISSED_KEY = 'doomscroll.demoNoticeDismissed';

/** Whether the reader closed the notice in this tab already. */
export function noticeDismissed(): boolean {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function dismissNotice(): void {
  try {
    sessionStorage.setItem(DISMISSED_KEY, 'true');
  } catch {
    // Without storage it is closed until the page reloads.
  }
}
