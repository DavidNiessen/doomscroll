import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import {
  cargoVersion,
  currentVersion,
  formatVersion,
  MAX_PRERELEASE,
  packageVersion,
  parseVersion,
  prereleaseVersion,
  setCargoVersion,
  setLockVersions,
  setPackageVersion,
  type Version,
  VERSION_FILES,
} from './version.ts';

const v = (text: string): Version => {
  const version = parseVersion(text);
  assert.ok(version, `${text} parses`);
  return version;
};

describe('parseVersion', () => {
  it('reads releases and numbered pre-releases', () => {
    assert.deepEqual(parseVersion('1.20.3'), { major: 1, minor: 20, patch: 3 });
    assert.deepEqual(parseVersion('1.20.4-57'), { major: 1, minor: 20, patch: 4, pre: 57 });
    assert.equal(formatVersion(v('0.2.1-9')), '0.2.1-9');
  });

  it('refuses what an installer or the tags cannot take', () => {
    for (const text of ['v1.2.3', '1.2', '1.2.3-beta.1', '1.2.3-pre.4', '01.2.3', '1.2.3-0']) {
      assert.equal(parseVersion(text), null, text);
    }
    assert.ok(parseVersion(`1.2.3-${MAX_PRERELEASE}`));
    assert.equal(parseVersion(`1.2.3-${MAX_PRERELEASE + 1}`), null);
  });
});

describe('prereleaseVersion', () => {
  it('is the next patch with the run number', () => {
    assert.equal(formatVersion(prereleaseVersion(v('0.4.2'), 57)), '0.4.3-57');
  });

  it('refuses a run number an installer cannot take', () => {
    assert.throws(() => prereleaseVersion(v('0.4.2'), 0), /cannot be a pre-release number/);
    assert.throws(() => prereleaseVersion(v('0.4.2'), MAX_PRERELEASE + 1), /cannot be/);
    assert.throws(() => prereleaseVersion(v('0.4.2'), Number.NaN), /cannot be/);
  });
});

describe('the version files', () => {
  it('are read and written without touching anything else', () => {
    const json =
      '{\n  "name": "app",\n  "version": "0.1.0",\n  "dependencies": { "x": "1.0.0" }\n}\n';
    assert.equal(packageVersion(json), '0.1.0');
    assert.equal(setPackageVersion(json, '0.2.0'), json.replace('"0.1.0"', '"0.2.0"'));

    const toml = [
      '[workspace]',
      'members = ["a"]',
      '',
      '[workspace.package]',
      'edition = "2024"',
      'version = "0.1.0"',
      '',
      '[workspace.dependencies]',
      'serde = { version = "1" }',
      '',
    ].join('\n');
    assert.equal(cargoVersion(toml), '0.1.0');
    assert.equal(setCargoVersion(toml, '0.2.0'), toml.replace('"0.1.0"', '"0.2.0"'));
  });

  it('move the crates of the workspace in Cargo.lock, and nothing else', () => {
    const lock = [
      'version = 4',
      '',
      '[[package]]',
      'name = "app"',
      'version = "0.1.0"',
      'dependencies = [',
      ' "serde",',
      ']',
      '',
      '[[package]]',
      'name = "serde"',
      'version = "0.1.0"',
      'source = "registry+https://github.com/rust-lang/crates.io-index"',
      '',
    ].join('\n');
    const updated = setLockVersions(lock, '0.1.0', '0.1.1-57');
    assert.equal(
      updated,
      lock.replace('name = "app"\nversion = "0.1.0"', 'name = "app"\nversion = "0.1.1-57"'),
    );
    assert.throws(() => setLockVersions(lock, '0.2.0', '0.3.0'), /app at 0\.1\.0, not 0\.2\.0/);
  });

  it('agree in the repository', () => {
    const app = readFileSync(VERSION_FILES.app, 'utf8');
    const cargo = readFileSync(VERSION_FILES.cargo, 'utf8');
    const version = formatVersion(currentVersion(app, cargo));
    // Cargo.lock records the same version for every crate of the workspace.
    const lock = readFileSync(VERSION_FILES.lock, 'utf8');
    assert.equal(setLockVersions(lock, version, version), lock);
  });

  it('must agree', () => {
    assert.throws(
      () => currentVersion('{ "version": "0.2.0" }', '[workspace.package]\nversion = "0.1.0"\n'),
      /Cargo\.toml at 0\.1\.0/,
    );
  });
});

// release-please raises the version of a release (release-please-config.json);
// this script sets the version of a pre-release. Both write the same files.
describe('release-please', () => {
  const config = JSON.parse(readFileSync('release-please-config.json', 'utf8')) as {
    packages: Record<string, { 'extra-files': { path: string; jsonpath: string }[] }>;
  };
  const manifest = JSON.parse(readFileSync('.release-please-manifest.json', 'utf8')) as Record<
    string,
    string
  >;

  it('raises the version in the files this script sets', () => {
    const files = config.packages['.']?.['extra-files'] ?? [];
    assert.deepEqual(Object.fromEntries(files.map(({ path, jsonpath }) => [path, jsonpath])), {
      [VERSION_FILES.app]: '$.version',
      [VERSION_FILES.cargo]: '$.workspace.package.version',
      [VERSION_FILES.lock]: '$.package[?(!@.source)].version',
    });
  });

  it('knows the version of the last release, once there is one', () => {
    const released = manifest['.'];
    if (released === undefined) return;
    const app = readFileSync(VERSION_FILES.app, 'utf8');
    const cargo = readFileSync(VERSION_FILES.cargo, 'utf8');
    assert.equal(formatVersion(currentVersion(app, cargo)), released);
  });
});
