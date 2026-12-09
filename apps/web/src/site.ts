/** Facts about the project shared by every page of the website. */

export const REPOSITORY = 'DavidNiessen/doomscroll';
export const REPOSITORY_URL = `https://github.com/${REPOSITORY}`;
export const RELEASES_URL = `${REPOSITORY_URL}/releases`;
export const LATEST_RELEASE_URL = `${RELEASES_URL}/latest`;
export const ISSUES_URL = `${REPOSITORY_URL}/issues`;
export const LICENSE_URL = `${REPOSITORY_URL}/blob/main/LICENSE`;

/**
 * A path inside the site, under the base it is served from (for example
 * `/doomscroll/` on a project's GitHub Pages). `path` is relative, like `docs/`.
 */
export function href(path = ''): string {
  return `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}${path}`;
}
