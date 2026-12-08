/** Where the project lives; shown in the app and opened in the browser. */
export const REPOSITORY_URL = 'https://github.com/DavidNiessen/doomscroll';
export const WEBSITE_URL = 'https://davidniessen.github.io/doomscroll/';
export const DOCS_URL = `${WEBSITE_URL}docs/`;
export const LICENSE_URL = `${REPOSITORY_URL}/blob/main/LICENSE`;
/** A new issue for a provider that stopped working. */
export const PROVIDER_ISSUE_URL = `${REPOSITORY_URL}/issues/new?template=provider-broken.yml`;
/** A new issue of any other kind. */
export const NEW_ISSUE_URL = `${REPOSITORY_URL}/issues/new/choose`;

/**
 * The project's own pages. The app opens links below these, and links to
 * the providers' sites; nothing else. Keep in step with `PROJECT_PAGES` in
 * `src-tauri/src/commands.rs`, which enforces the rule.
 */
export const PROJECT_PAGES: readonly string[] = [REPOSITORY_URL, WEBSITE_URL];

function segments(url: URL): string[] {
  return url.pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => segment.toLowerCase());
}

/** Whether `url` is the page `base` or below it, by whole path segments. */
function isWithin(url: URL, base: URL): boolean {
  if (url.host !== base.host) return false;
  const path = segments(url);
  return segments(base).every((segment, index) => path[index] === segment);
}

/** Whether `host` is the site at `origin` or below it (`www.` aside). */
function isProviderHost(origin: string, host: string): boolean {
  const site = new URL(origin).hostname.replace(/^www\./, '');
  return host === site || host.endsWith(`.${site}`);
}

/**
 * Whether the app can open `href` in the browser: an HTTPS page of a
 * provider at one of `providerOrigins`, or one of the project's own.
 */
export function isOpenable(href: string, providerOrigins: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  return (
    providerOrigins.some((origin) => isProviderHost(origin, url.hostname)) ||
    PROJECT_PAGES.some((page) => isWithin(url, new URL(page)))
  );
}
