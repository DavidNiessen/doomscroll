import { describe, expect, it, vi } from 'vitest';

import {
  type Asset,
  classify,
  formatSize,
  latestRelease,
  parseRelease,
  recommended,
} from './release';

function asset(name: string, size = 50_000_000): Asset {
  return { name, size, browser_download_url: `https://example.com/${name}` };
}

/** What tauri-action uploads for a release, updater files included. */
const ASSETS = [
  asset('Doomscroll_0.2.0_universal.dmg'),
  asset('Doomscroll_universal.app.tar.gz'),
  asset('Doomscroll_universal.app.tar.gz.sig'),
  asset('Doomscroll_0.2.0_x64_en-US.msi'),
  asset('Doomscroll_0.2.0_x64-setup.exe'),
  asset('Doomscroll_0.2.0_x64-setup.exe.sig'),
  asset('Doomscroll_0.2.0_amd64.deb'),
  asset('Doomscroll-0.2.0-1.x86_64.rpm'),
  asset('Doomscroll_0.2.0_amd64.AppImage'),
  asset('Doomscroll_0.2.0_aarch64.AppImage'),
  asset('Doomscroll_0.2.0_universal.apk'),
  asset('latest.json', 2_000),
];

describe('classify', () => {
  it('knows every installable format and its architecture', () => {
    expect(classify(asset('Doomscroll_0.2.0_aarch64.dmg'))).toMatchObject({
      platform: 'macos',
      format: 'Disk image (.dmg)',
      arch: 'arm64',
    });
    expect(classify(asset('Doomscroll-0.2.0-1.x86_64.rpm'))).toMatchObject({
      platform: 'linux',
      arch: 'x64',
    });
    expect(classify(asset('Doomscroll_0.2.0_universal.apk'))).toMatchObject({
      platform: 'android',
      arch: 'universal',
    });
  });

  it('skips updater archives, signatures and manifests', () => {
    expect(classify(asset('Doomscroll_universal.app.tar.gz'))).toBeNull();
    expect(classify(asset('Doomscroll_0.2.0_x64-setup.exe.sig'))).toBeNull();
    expect(classify(asset('latest.json'))).toBeNull();
  });
});

describe('parseRelease', () => {
  const release = parseRelease({
    tag_name: 'v0.2.0',
    html_url: 'https://github.com/DavidNiessen/doomscroll/releases/tag/v0.2.0',
    published_at: '2026-12-01T10:00:00Z',
    assets: ASSETS,
  });

  it('reads the version without its "v"', () => {
    expect(release?.version).toBe('0.2.0');
  });

  it('keeps only what people install, most recommended first', () => {
    expect(release?.downloads.map((download) => download.url.split('/').pop())).toEqual([
      'Doomscroll_0.2.0_universal.dmg',
      'Doomscroll_0.2.0_x64-setup.exe',
      'Doomscroll_0.2.0_x64_en-US.msi',
      'Doomscroll_0.2.0_aarch64.AppImage',
      'Doomscroll_0.2.0_amd64.AppImage',
      'Doomscroll_0.2.0_amd64.deb',
      'Doomscroll-0.2.0-1.x86_64.rpm',
      'Doomscroll_0.2.0_universal.apk',
    ]);
  });

  it('refuses anything that is not a release', () => {
    expect(parseRelease(null)).toBeNull();
    expect(parseRelease({ message: 'Not Found' })).toBeNull();
  });
});

describe('recommended', () => {
  const downloads = ASSETS.map(classify).filter((download) => download !== null);

  it('offers the installer on Windows and the AppImage on Linux', () => {
    expect(recommended(downloads, 'windows')?.format).toBe('Installer (.exe)');
    expect(recommended(downloads, 'linux')?.format).toBe('AppImage');
  });

  it('prefers a universal build, then Apple silicon', () => {
    expect(recommended(downloads, 'macos')?.arch).toBe('universal');
    const split = [
      classify(asset('Doomscroll_0.2.0_x64.dmg')),
      classify(asset('Doomscroll_0.2.0_aarch64.dmg')),
    ].filter((download) => download !== null);
    expect(recommended(split, 'macos')?.arch).toBe('arm64');
  });

  it('offers nothing for a platform without a build', () => {
    expect(recommended([], 'android')).toBeUndefined();
  });
});

describe('latestRelease', () => {
  it('is null, quietly, while there is no release yet', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchImpl = vi.fn(() => Promise.resolve(new Response('{}', { status: 404 })));
    await expect(latestRelease(fetchImpl)).resolves.toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('is null, without asking GitHub, when told there is no release', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })));
    await expect(latestRelease(fetchImpl, { SITE_RELEASE: 'none' })).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is null, with a warning, when GitHub cannot be reached', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchImpl = vi.fn(() => Promise.reject(new TypeError('fetch failed')));
    await expect(latestRelease(fetchImpl)).resolves.toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('formatSize', () => {
  it('rounds like a download page', () => {
    expect(formatSize(8_400_000)).toBe('8.4 MB');
    expect(formatSize(84_400_000)).toBe('84 MB');
  });
});
