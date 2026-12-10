/**
 * The latest release, read from GitHub when the site is built, and its
 * files sorted into what each platform should download.
 */
import { REPOSITORY } from './site';

export type Platform = 'macos' | 'windows' | 'linux' | 'android';
export type Arch = 'universal' | 'arm64' | 'x64';

export interface Download {
  platform: Platform;
  /** What kind of file it is, e.g. "AppImage". */
  format: string;
  arch?: Arch;
  url: string;
  /** In bytes. */
  size: number;
}

export interface Release {
  version: string;
  url: string;
  publishedAt: string;
  downloads: Download[];
}

/** A release asset as the GitHub API returns it. */
export interface Asset {
  name: string;
  browser_download_url: string;
  size: number;
}

const FORMATS: readonly { test: RegExp; platform: Platform; format: string }[] = [
  { test: /\.dmg$/i, platform: 'macos', format: 'Disk image (.dmg)' },
  { test: /-setup\.exe$/i, platform: 'windows', format: 'Installer (.exe)' },
  { test: /\.msi$/i, platform: 'windows', format: 'Windows Installer (.msi)' },
  { test: /\.AppImage$/i, platform: 'linux', format: 'AppImage' },
  { test: /\.deb$/i, platform: 'linux', format: 'Debian, Ubuntu (.deb)' },
  { test: /\.rpm$/i, platform: 'linux', format: 'Fedora, openSUSE (.rpm)' },
  { test: /\.apk$/i, platform: 'android', format: 'APK' },
];

function archOf(name: string): Arch | undefined {
  if (/universal/i.test(name)) return 'universal';
  if (/aarch64|arm64/i.test(name)) return 'arm64';
  if (/x64|x86_64|amd64/i.test(name)) return 'x64';
  return undefined;
}

/**
 * What an asset is for, or `null` for files people do not download by
 * hand (updater archives, signatures, checksums).
 */
export function classify(asset: Asset): Download | null {
  const kind = FORMATS.find(({ test }) => test.test(asset.name));
  if (!kind) return null;
  const arch = archOf(asset.name);
  return {
    platform: kind.platform,
    format: kind.format,
    ...(arch ? { arch } : {}),
    url: asset.browser_download_url,
    size: asset.size,
  };
}

/** The order formats are offered in, most recommended first. */
const PREFERENCE: readonly string[] = FORMATS.map(({ format }) => format);
const ARCH_PREFERENCE: readonly (Arch | undefined)[] = ['universal', 'arm64', 'x64', undefined];

export function byPreference(a: Download, b: Download): number {
  return (
    PREFERENCE.indexOf(a.format) - PREFERENCE.indexOf(b.format) ||
    ARCH_PREFERENCE.indexOf(a.arch) - ARCH_PREFERENCE.indexOf(b.arch)
  );
}

/** The one file to offer someone on `platform`, if there is one. */
export function recommended(downloads: readonly Download[], platform: Platform) {
  return downloads.filter((download) => download.platform === platform).sort(byPreference)[0];
}

/** Turns the API's answer into a release, or `null` if it is not one. */
export function parseRelease(data: unknown): Release | null {
  if (typeof data !== 'object' || data === null) return null;
  const { tag_name, html_url, published_at, assets } = data as Record<string, unknown>;
  if (typeof tag_name !== 'string' || typeof html_url !== 'string' || !Array.isArray(assets)) {
    return null;
  }
  const downloads = (assets as Asset[])
    .map(classify)
    .filter((download) => download !== null)
    .sort(byPreference);
  return {
    version: tag_name.replace(/^v/, ''),
    url: html_url,
    publishedAt: typeof published_at === 'string' ? published_at : '',
    downloads,
  };
}

/**
 * The latest published release, or `null` when there is none yet or
 * GitHub cannot be reached: the site then points to the releases page
 * instead of failing to build.
 *
 * `SITE_RELEASE=none` builds the site as if nothing were released yet,
 * without asking GitHub, so a build does not depend on what is released
 * at the time (the end-to-end tests use it).
 */
export async function latestRelease(
  fetchImpl: typeof fetch = fetch,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<Release | null> {
  if (env.SITE_RELEASE === 'none') return null;
  const token = env.GITHUB_TOKEN;
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, {
      headers: {
        accept: 'application/vnd.github+json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      if (response.status !== 404) {
        console.warn(`Could not read the latest release: GitHub answered ${response.status}.`);
      }
      return null;
    }
    return parseRelease(await response.json());
  } catch (error) {
    console.warn('Could not read the latest release:', error);
    return null;
  }
}

/** A size in megabytes, the way download pages show it. */
export function formatSize(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
}
