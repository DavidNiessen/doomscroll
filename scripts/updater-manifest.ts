/**
 * Writes `latest.json`, the file released apps read to find an update,
 * for a published GitHub release: every signed installer of the release,
 * with its signature, under the platform keys the Tauri updater looks up.
 *
 *   node scripts/updater-manifest.ts <release.json> <signatures dir> <out file>
 *
 * `release.json` is the release as the GitHub API returns it; the
 * signatures directory holds its `.sig` assets. The publish workflow
 * (`.github/workflows/publish.yml`) runs this when a release is published
 * or its notes change, so the notes and date are the published ones.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface Release {
  tag_name: string;
  body: string | null;
  published_at: string | null;
  assets: ReleaseAsset[];
}

export interface PlatformEntry {
  url: string;
  signature: string;
}

export interface Manifest {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, PlatformEntry>;
}

/** Every platform a release must serve; a manifest without one is refused. */
export const REQUIRED_PLATFORMS = [
  'darwin-aarch64',
  'darwin-x86_64',
  'linux-x86_64',
  'windows-x86_64',
] as const;

function arch(name: string): 'x86_64' | 'aarch64' | 'universal' | null {
  const lower = name.toLowerCase();
  if (lower.includes('universal')) return 'universal';
  if (/(aarch64|arm64)/.test(lower)) return 'aarch64';
  if (/(x86_64|amd64|x64)/.test(lower)) return 'x86_64';
  return null;
}

/**
 * The updater's keys for an installer, by its file name. The updater looks
 * for `<os>-<arch>-<installer>` first, then `<os>-<arch>`: the plain key is
 * what an installation of unknown kind gets.
 */
export function platformKeys(name: string, macArchives: number): string[] {
  const found = arch(name);
  if (name.endsWith('.app.tar.gz')) {
    // The release builds one universal app. An archive without an
    // architecture in its name can only be that one when it is alone.
    const universal = found === 'universal' || (found === null && macArchives === 1);
    if (universal) return ['darwin-aarch64', 'darwin-x86_64'];
    return found ? [`darwin-${found}`] : [];
  }
  if (found === null || found === 'universal') return [];
  if (name.endsWith('.AppImage')) return [`linux-${found}`, `linux-${found}-appimage`];
  if (name.endsWith('.deb')) return [`linux-${found}-deb`];
  if (name.endsWith('.rpm')) return [`linux-${found}-rpm`];
  // The NSIS installer is the one the docs recommend, so it is the default.
  if (name.endsWith('-setup.exe')) return [`windows-${found}`, `windows-${found}-nsis`];
  if (name.endsWith('.msi')) return [`windows-${found}-msi`];
  return [];
}

/**
 * The manifest for `release`, given the contents of its signature files by
 * asset name (`<installer>.sig`).
 */
export function buildManifest(release: Release, signatures: ReadonlyMap<string, string>): Manifest {
  const version = release.tag_name.replace(/^v/, '');
  if (!release.published_at) throw new Error(`${release.tag_name} is not published.`);

  const signed = release.assets.filter((asset) => signatures.has(`${asset.name}.sig`));
  const macArchives = signed.filter((asset) => asset.name.endsWith('.app.tar.gz')).length;
  const platforms: Record<string, PlatformEntry> = {};
  for (const asset of signed) {
    for (const key of platformKeys(asset.name, macArchives)) {
      if (key in platforms) throw new Error(`Two installers for ${key}, one is ${asset.name}.`);
      platforms[key] = {
        url: asset.browser_download_url,
        signature: (signatures.get(`${asset.name}.sig`) ?? '').trim(),
      };
    }
  }

  const missing = REQUIRED_PLATFORMS.filter((key) => !(key in platforms));
  if (missing.length > 0) {
    throw new Error(`No signed installer for ${missing.join(', ')} in ${release.tag_name}.`);
  }
  return {
    version,
    notes: release.body ?? '',
    pub_date: release.published_at,
    platforms,
  };
}

function main(args: string[]): void {
  const [releaseFile, signatureDir, outFile] = args;
  if (!releaseFile || !signatureDir || !outFile) {
    console.error('Usage: node scripts/updater-manifest.ts <release.json> <signatures dir> <out>');
    process.exit(1);
  }
  const release = JSON.parse(readFileSync(releaseFile, 'utf8')) as Release;
  const signatures = new Map(
    readdirSync(signatureDir)
      .filter((name) => name.endsWith('.sig'))
      .map((name) => [name, readFileSync(join(signatureDir, name), 'utf8')] as const),
  );
  const manifest = buildManifest(release, signatures);
  writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`);
  console.warn(`Wrote ${outFile}: ${Object.keys(manifest.platforms).join(', ')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
