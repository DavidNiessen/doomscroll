import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import {
  cargoVersion,
  isNewer,
  packageVersion,
  parseVersion,
  setCargoVersion,
  setPackageVersion,
  tagProblem,
  VERSION_FILES,
} from './release.ts';

describe('parseVersion', () => {
  it('reads plain versions only', () => {
    assert.deepEqual(parseVersion('1.20.3'), [1, 20, 3]);
    assert.equal(parseVersion('v1.2.3'), null);
    assert.equal(parseVersion('1.2'), null);
    assert.equal(parseVersion('1.2.3-beta.1'), null);
    assert.equal(parseVersion('01.2.3'), null);
  });
});

describe('isNewer', () => {
  it('compares part by part, as numbers', () => {
    assert.equal(isNewer([0, 10, 0], [0, 9, 9]), true);
    assert.equal(isNewer([1, 0, 0], [0, 99, 99]), true);
    assert.equal(isNewer([0, 1, 0], [0, 1, 0]), false);
    assert.equal(isNewer([0, 1, 0], [0, 1, 1]), false);
  });
});

describe('the version files', () => {
  it('are read and written without touching anything else', () => {
    const json =
      '{\n  "name": "app",\n  "version": "0.1.0",\n  "dependencies": { "x": "1.0.0" }\n}\n';
    assert.equal(packageVersion(json), '0.1.0');
    const next = setPackageVersion(json, '0.2.0');
    assert.equal(next, json.replace('"0.1.0"', '"0.2.0"'));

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

  it('agree in the repository', () => {
    const app = readFileSync(VERSION_FILES.app, 'utf8');
    const cargo = readFileSync(VERSION_FILES.cargo, 'utf8');
    assert.equal(cargoVersion(cargo), packageVersion(app));
  });
});

describe('tagProblem', () => {
  const app = '{ "version": "0.2.0" }';
  const cargo = '[workspace.package]\nversion = "0.2.0"\n';

  it('accepts the tag of the version', () => {
    assert.equal(tagProblem('v0.2.0', app, cargo), null);
  });

  it('refuses another tag, or versions that disagree', () => {
    assert.match(tagProblem('v0.3.0', app, cargo) ?? '', /does not match/);
    assert.match(tagProblem('0.2.0', app, cargo) ?? '', /does not match/);
    assert.match(
      tagProblem('v0.2.0', app, cargo.replace('0.2.0', '0.1.0')) ?? '',
      /Cargo\.toml at 0\.1\.0/,
    );
  });
});
