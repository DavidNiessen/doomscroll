/**
 * Reads, picks and sets the version. The release workflows run it; the
 * version is written down in `apps/app/package.json` (Tauri reads it),
 * `Cargo.toml` and, for the crates of the workspace, `Cargo.lock`.
 *
 *   node scripts/version.ts current             the version on this checkout
 *   node scripts/version.ts release minor       the next release: patch, minor,
 *   node scripts/version.ts release 1.0.0         major or an exact version
 *   node scripts/version.ts prerelease 57       the pre-release of run 57
 *   node scripts/version.ts set 0.2.1-57        writes a version everywhere
 *
 * Releases are plain `x.y.z`. Pre-releases are the next patch with the
 * number of the workflow run, `x.y.(z+1)-N`: Windows installers (MSI) only
 * take a number there, and no bigger than 65535.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Where the version is written down, relative to the repository. */
export const VERSION_FILES = {
  app: 'apps/app/package.json',
  cargo: 'Cargo.toml',
  lock: 'Cargo.lock',
} as const;

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** The pre-release number, `57` in `1.2.3-57`. */
  pre?: number;
}

/** The largest pre-release number a Windows installer (MSI) accepts. */
export const MAX_PRERELEASE = 65_535;

const NUMBER = '(0|[1-9]\\d*)';
const VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-${NUMBER})?$`);

/** Reads `1.2.3` or `1.2.3-57`; anything else is `null`. */
export function parseVersion(text: string): Version | null {
  const match = VERSION.exec(text.trim());
  if (!match) return null;
  const version: Version = {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
  if (match[4] !== undefined) {
    const pre = Number(match[4]);
    if (pre < 1 || pre > MAX_PRERELEASE) return null;
    version.pre = pre;
  }
  return version;
}

export function formatVersion({ major, minor, patch, pre }: Version): string {
  return `${major}.${minor}.${patch}${pre === undefined ? '' : `-${pre}`}`;
}

/** Whether `a` comes after `b`, as semver orders them: `1.2.3-4` before `1.2.3`. */
export function isNewer(a: Version, b: Version): boolean {
  const parts = [a.major - b.major, a.minor - b.minor, a.patch - b.patch];
  const difference = parts.find((part) => part !== 0);
  if (difference !== undefined) return difference > 0;
  if (a.pre === b.pre) return false;
  if (a.pre === undefined) return true;
  if (b.pre === undefined) return false;
  return a.pre > b.pre;
}

export type Bump = 'patch' | 'minor' | 'major';

/**
 * The version a release makes from `current`: raised by `request`, or the
 * exact version it names. An exact version has to be newer than `current`,
 * except `current` itself, which is how its first release is made.
 */
export function releaseVersion(current: Version, request: string): Version {
  const base = { major: current.major, minor: current.minor, patch: current.patch };
  if (request === 'major') return { major: base.major + 1, minor: 0, patch: 0 };
  if (request === 'minor') return { major: base.major, minor: base.minor + 1, patch: 0 };
  if (request === 'patch') return { ...base, patch: base.patch + 1 };

  const exact = parseVersion(request.replace(/^v/, ''));
  if (!exact || exact.pre !== undefined) {
    throw new Error(`"${request}" is not patch, minor, major or a version such as 1.2.3.`);
  }
  if (formatVersion(exact) !== formatVersion(current) && !isNewer(exact, current)) {
    throw new Error(`${formatVersion(exact)} is not newer than ${formatVersion(current)}.`);
  }
  return exact;
}

/** The pre-release of workflow run `run`: the patch after `current`. */
export function prereleaseVersion(current: Version, run: number): Version {
  if (!Number.isInteger(run) || run < 1 || run > MAX_PRERELEASE) {
    throw new Error(
      `The run number ${run} cannot be a pre-release number (1 to ${MAX_PRERELEASE}).`,
    );
  }
  return { major: current.major, minor: current.minor, patch: current.patch + 1, pre: run };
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

/**
 * `Cargo.lock` with the crates of the workspace at `version`. They are the
 * packages without a `source`, and every one takes the workspace version,
 * so each of them has to be at `from`.
 */
export function setLockVersions(lock: string, from: string, version: string): string {
  let found = 0;
  const updated = lock
    .split(/(?=^\[\[package\]\]$)/m)
    .map((block) => {
      if (!block.startsWith('[[package]]') || /^source = /m.test(block)) return block;
      const name = /^name = "([^"]*)"$/m.exec(block)?.[1] ?? '(unnamed)';
      const current = /^version = "([^"]*)"$/m.exec(block)?.[1];
      if (current !== from) {
        throw new Error(`Cargo.lock has ${name} at ${current ?? 'no version'}, not ${from}.`);
      }
      found++;
      return block.replace(/^version = "[^"]*"$/m, `version = "${version}"`);
    })
    .join('');
  if (found === 0) throw new Error('Cargo.lock has no crates of the workspace.');
  return updated;
}

/** The version the files agree on; they have to agree. */
export function currentVersion(appJson: string, cargoToml: string): Version {
  const app = packageVersion(appJson);
  const cargo = cargoVersion(cargoToml);
  if (app !== cargo) throw new Error(`The app is at ${app}, but Cargo.toml at ${cargo}.`);
  const version = parseVersion(app);
  if (!version) throw new Error(`${app} is not a version this project uses.`);
  return version;
}

function read(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

function write(path: string, text: string): void {
  writeFileSync(new URL(`../${path}`, import.meta.url), text);
}

function readCurrent(): Version {
  return currentVersion(read(VERSION_FILES.app), read(VERSION_FILES.cargo));
}

/** Writes `version` into every file that records it. */
function setVersion(text: string | undefined): string {
  const version = parseVersion(text ?? '');
  if (!version) throw new Error(`"${text ?? ''}" is not a version such as 1.2.3 or 1.2.3-45.`);
  const from = formatVersion(readCurrent());
  const to = formatVersion(version);
  write(VERSION_FILES.app, setPackageVersion(read(VERSION_FILES.app), to));
  write(VERSION_FILES.cargo, setCargoVersion(read(VERSION_FILES.cargo), to));
  write(VERSION_FILES.lock, setLockVersions(read(VERSION_FILES.lock), from, to));
  return to;
}

const USAGE =
  'Usage: node scripts/version.ts current | release <patch|minor|major|x.y.z> | prerelease <run> | set <version>';

function run([command, argument]: string[]): string {
  switch (command) {
    case 'current':
      return formatVersion(readCurrent());
    case 'release':
      if (!argument) throw new Error(USAGE);
      return formatVersion(releaseVersion(readCurrent(), argument));
    case 'prerelease':
      if (!argument) throw new Error(USAGE);
      return formatVersion(prereleaseVersion(readCurrent(), Number(argument)));
    case 'set':
      return setVersion(argument);
    default:
      throw new Error(USAGE);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    // The result alone goes to stdout: the workflows read it.
    process.stdout.write(`${run(process.argv.slice(2))}\n`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
