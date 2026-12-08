/**
 * Starts a release: sets the new version everywhere it is written down,
 * commits that and tags it. Releasing the version as it stands, the first
 * time, only tags it. Pushing the tag then builds the release on
 * GitHub (`.github/workflows/release.yml`).
 *
 *   pnpm release 0.2.0
 *
 * The release workflow runs `node scripts/release.ts --check v0.2.0` to
 * refuse a tag that does not match the versions in the repository.
 *
 * Run it on an up-to-date `main` with nothing uncommitted. CONTRIBUTING.md
 * describes the whole release.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Where the version is written down: the app (Tauri reads it) and Rust. */
export const VERSION_FILES = {
  app: 'apps/app/package.json',
  cargo: 'Cargo.toml',
} as const;

export type Version = readonly [major: number, minor: number, patch: number];

/**
 * Reads `1.2.3`. Pre-release and build suffixes are refused: Windows
 * installers take plain numbers only, and every release is a full one.
 */
export function parseVersion(text: string): Version | null {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNewer(next: Version, current: Version): boolean {
  for (let index = 0; index < 3; index++) {
    const a = next[index] ?? 0;
    const b = current[index] ?? 0;
    if (a !== b) return a > b;
  }
  return false;
}

/** The `version` of a package.json, read and written as text to keep its layout. */
export function packageVersion(json: string): string {
  const version: unknown = (JSON.parse(json) as { version?: unknown }).version;
  if (typeof version !== 'string') throw new Error('The package has no version.');
  return version;
}

export function setPackageVersion(json: string, version: string): string {
  return json.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${version}"`);
}

const WORKSPACE_VERSION = /(\[workspace\.package\][^[]*?\nversion\s*=\s*)"([^"]*)"/;

/** The version every crate takes from `[workspace.package]`. */
export function cargoVersion(toml: string): string {
  const version = WORKSPACE_VERSION.exec(toml)?.[2];
  if (version === undefined) throw new Error('Cargo.toml has no [workspace.package] version.');
  return version;
}

export function setCargoVersion(toml: string, version: string): string {
  return toml.replace(WORKSPACE_VERSION, `$1"${version}"`);
}

/** Why `tag` cannot be released from these files, or null when it can. */
export function tagProblem(tag: string, appJson: string, cargoToml: string): string | null {
  const app = packageVersion(appJson);
  const cargo = cargoVersion(cargoToml);
  if (app !== cargo) return `The app is at ${app}, but Cargo.toml at ${cargo}.`;
  if (tag !== `v${app}`) return `The tag ${tag} does not match the version, ${app}.`;
  return null;
}

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function main(argument: string | undefined): void {
  const next = argument === undefined ? null : parseVersion(argument);
  if (!next || argument === undefined) {
    fail('Usage: pnpm release <version>, for example pnpm release 0.2.0');
  }

  process.chdir(fileURLToPath(new URL('..', import.meta.url)));
  if (git('status', '--porcelain')) fail('Commit or stash your changes first.');
  if (git('branch', '--show-current') !== 'main') fail('Releases are made from main.');
  git('fetch', '--quiet', 'origin', 'main');
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) {
    fail('Your main is not the same as origin/main: pull or push first.');
  }

  const app = readFileSync(VERSION_FILES.app, 'utf8');
  const cargo = readFileSync(VERSION_FILES.cargo, 'utf8');
  const current = packageVersion(app);
  if (cargoVersion(cargo) !== current) {
    fail(`The app is at ${current}, but Cargo.toml at ${cargoVersion(cargo)}. Make them agree.`);
  }
  const tag = `v${argument}`;
  if (git('tag', '--list', tag)) fail(`The tag ${tag} exists already.`);
  // The version as it stands can be released once, which is how the first
  // release is made; any other has to be newer.
  const currentVersion = parseVersion(current);
  const releasesCurrent = argument === current;
  if (!releasesCurrent && currentVersion && !isNewer(next, currentVersion)) {
    fail(`${argument} is not newer than the current version, ${current}.`);
  }

  if (!releasesCurrent) {
    writeFileSync(VERSION_FILES.app, setPackageVersion(app, argument));
    writeFileSync(VERSION_FILES.cargo, setCargoVersion(cargo, argument));
    // Writes the crates' new version into Cargo.lock, and nothing else.
    execFileSync('cargo', ['update', '--workspace', '--offline'], { stdio: 'inherit' });

    git('add', VERSION_FILES.app, VERSION_FILES.cargo, 'Cargo.lock');
    git('commit', '--quiet', '--message', `chore(release): ${tag}`);
  }
  git('tag', '--annotate', tag, '--message', `Doomscroll ${argument}`);

  console.warn(`Tagged ${tag}. Push it to build the release:\n\n  git push origin main ${tag}\n`);
}

function check(tag: string | undefined): void {
  process.chdir(fileURLToPath(new URL('..', import.meta.url)));
  if (!tag) fail('Usage: node scripts/release.ts --check <tag>');
  const problem = tagProblem(
    tag,
    readFileSync(VERSION_FILES.app, 'utf8'),
    readFileSync(VERSION_FILES.cargo, 'utf8'),
  );
  if (problem) fail(`${problem} Start releases with pnpm release.`);
  console.warn(`${tag} matches the version in the repository.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--check') check(process.argv[3]);
  else main(process.argv[2]);
}
