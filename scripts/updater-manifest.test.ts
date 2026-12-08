import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildManifest, platformKeys, type Release } from './updater-manifest.ts';

const DOWNLOAD = 'https://github.com/DavidNiessen/doomscroll/releases/download/v0.2.0';

/** The installers a release build uploads, as Tauri names them. */
const INSTALLERS = [
  'Doomscroll_universal.app.tar.gz',
  'Doomscroll_0.2.0_universal.dmg',
  'Doomscroll_0.2.0_amd64.AppImage',
  'Doomscroll_0.2.0_amd64.deb',
  'Doomscroll-0.2.0-1.x86_64.rpm',
  'Doomscroll_0.2.0_x64-setup.exe',
  'Doomscroll_0.2.0_x64_en-US.msi',
];
/** Every installer but the disk image has an updater signature. */
const SIGNED = INSTALLERS.filter((name) => !name.endsWith('.dmg'));

function release(names: string[], overrides: Partial<Release> = {}): Release {
  return {
    tag_name: 'v0.2.0',
    body: '## What’s Changed\n\n* Faster start',
    published_at: '2026-12-08T10:00:00Z',
    assets: names.map((name) => ({ name, browser_download_url: `${DOWNLOAD}/${name}` })),
    ...overrides,
  };
}

function signatures(names: string[]): Map<string, string> {
  return new Map(names.map((name) => [`${name}.sig`, `signature of ${name}\n`]));
}

describe('platformKeys', () => {
  it('serves both Macs from the universal app', () => {
    assert.deepEqual(platformKeys('Doomscroll_universal.app.tar.gz', 1), [
      'darwin-aarch64',
      'darwin-x86_64',
    ]);
    assert.deepEqual(platformKeys('Doomscroll.app.tar.gz', 1), ['darwin-aarch64', 'darwin-x86_64']);
    assert.deepEqual(platformKeys('Doomscroll.app.tar.gz', 2), []);
    assert.deepEqual(platformKeys('Doomscroll_aarch64.app.tar.gz', 2), ['darwin-aarch64']);
  });

  it('makes the AppImage and the NSIS installer the defaults', () => {
    assert.deepEqual(platformKeys('Doomscroll_0.2.0_amd64.AppImage', 0), [
      'linux-x86_64',
      'linux-x86_64-appimage',
    ]);
    assert.deepEqual(platformKeys('Doomscroll_0.2.0_amd64.deb', 0), ['linux-x86_64-deb']);
    assert.deepEqual(platformKeys('Doomscroll-0.2.0-1.x86_64.rpm', 0), ['linux-x86_64-rpm']);
    assert.deepEqual(platformKeys('Doomscroll_0.2.0_x64-setup.exe', 0), [
      'windows-x86_64',
      'windows-x86_64-nsis',
    ]);
    assert.deepEqual(platformKeys('Doomscroll_0.2.0_x64_en-US.msi', 0), ['windows-x86_64-msi']);
  });

  it('ignores files that are not installers', () => {
    assert.deepEqual(platformKeys('latest.json', 0), []);
    assert.deepEqual(platformKeys('Doomscroll_0.2.0_universal.dmg', 1), []);
  });
});

describe('buildManifest', () => {
  it('lists every signed installer with the published notes and date', () => {
    const manifest = buildManifest(release(INSTALLERS), signatures(SIGNED));
    assert.equal(manifest.version, '0.2.0');
    assert.equal(manifest.notes, '## What’s Changed\n\n* Faster start');
    assert.equal(manifest.pub_date, '2026-12-08T10:00:00Z');
    assert.deepEqual(Object.keys(manifest.platforms).sort(), [
      'darwin-aarch64',
      'darwin-x86_64',
      'linux-x86_64',
      'linux-x86_64-appimage',
      'linux-x86_64-deb',
      'linux-x86_64-rpm',
      'windows-x86_64',
      'windows-x86_64-msi',
      'windows-x86_64-nsis',
    ]);
    assert.deepEqual(manifest.platforms['windows-x86_64'], {
      url: `${DOWNLOAD}/Doomscroll_0.2.0_x64-setup.exe`,
      signature: 'signature of Doomscroll_0.2.0_x64-setup.exe',
    });
  });

  it('leaves out installers without a signature', () => {
    const unsigned = SIGNED.filter((name) => !name.endsWith('.rpm'));
    const manifest = buildManifest(release(INSTALLERS), signatures(unsigned));
    assert.equal(manifest.platforms['linux-x86_64-rpm'], undefined);
  });

  it('refuses a release that misses a platform', () => {
    const noWindows = SIGNED.filter((name) => !/(\.exe|\.msi)$/.test(name));
    assert.throws(
      () => buildManifest(release(INSTALLERS), signatures(noWindows)),
      /windows-x86_64/,
    );
  });

  it('refuses a release that is not published', () => {
    assert.throws(
      () => buildManifest(release(INSTALLERS, { published_at: null }), signatures(SIGNED)),
      /not published/,
    );
  });
});
