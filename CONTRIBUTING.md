# Contributing to Doomscroll

Thanks for helping. Fixes for providers that broke are the most welcome contribution of all:
TikTok, Instagram and YouTube change their websites often, and every fix helps everyone.

## Before you start

- **Found a bug?** Look through the [open issues](https://github.com/DavidNiessen/doomscroll/issues)
  first, then open one with the [bug form](https://github.com/DavidNiessen/doomscroll/issues/new?template=bug_report.yml),
  or the [provider form](https://github.com/DavidNiessen/doomscroll/issues/new?template=provider-broken.yml)
  for a feed that stopped loading.
- **Want to change how something works, or add a feature?** Open a
  [feature request](https://github.com/DavidNiessen/doomscroll/issues/new?template=feature_request.yml)
  first, so we can agree on the idea before you spend time on code.
- **Small fixes**, such as a typo, a broken link or a provider fix, can go straight to a pull
  request.
- **Security problems never go in a public issue.** See [SECURITY.md](SECURITY.md).

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

You need:

- [Node.js](https://nodejs.org) 22.12 or later and [pnpm](https://pnpm.io) 10
- [Rust](https://rustup.rs) through `rustup`. `rust-toolchain.toml` pins the version, and
  `rustup` installs it by itself.
- The [system packages Tauri needs](https://v2.tauri.app/start/prerequisites/) on your platform.
  On Debian and Ubuntu:

  ```sh
  sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
    libssl-dev libayatana-appindicator3-dev librsvg2-dev
  ```

Then:

```sh
git clone https://github.com/DavidNiessen/doomscroll.git
cd doomscroll
pnpm install   # also installs the Git hooks
pnpm dev       # the app, with hot reloading
```

Most interface work needs no Rust build at all. `pnpm dev:ui` serves the interface alone at
`http://localhost:1420`, on an in-browser mock backend with sample boards, videos, history and
stats. Add `?mock=fresh` to the address to start as a new user, and `?mockChrome=windows`,
`macos` or `linux` to see the title bar the desktop app draws on that system.

`pnpm dev:web` serves the website and the docs at `http://localhost:4321/`.

## How the code fits together

| Path                             | What it is                                                        |
| -------------------------------- | ----------------------------------------------------------------- |
| `apps/app/src`                   | The React interface. Features live in `src/features/<feature>/`   |
| `apps/app/src/mock`              | The mock backend behind `pnpm dev:ui`, the unit and the e2e tests |
| `apps/app/src-tauri`             | The Tauri app: commands, windows, the updater                     |
| `apps/app/src/lib/bindings`      | TypeScript types generated from Rust; never edit them by hand     |
| `apps/app/embed`, `src/embed`    | The YouTube embed page the app serves itself and frames           |
| `apps/web`                       | The website: landing page, docs and the demo                      |
| `crates/doomscroll-core`         | Models, the provider abstraction, the feed engine, SQLite storage |
| `crates/doomscroll-providers`    | TikTok, Instagram and YouTube adapters, with fixture tests        |
| `crates/doomscroll-media`        | The media proxy: streaming, caching and preloading videos         |
| `crates/doomscroll-net`          | The HTTP client and cookie jar                                    |
| `plugins/tauri-plugin-webbridge` | Hidden provider pages and sign-in windows                         |
| `packages/tokens`                | Design tokens shared by the app and the website                   |
| `packages/embed-protocol`        | Messages between the app and the YouTube embed page               |
| `scripts`                        | Repository scripts: versions and the updater manifest             |

[Architecture](https://doomscroll.niessen.dev/docs/architecture/) explains how a
feed gets from a provider to the screen.

## Checks

CI runs these on every pull request. Run them before you open one:

```sh
pnpm check          # formatting, lint, types and unit tests of every package
pnpm rust:lint      # clippy; warnings are errors
pnpm rust:test      # Rust tests; also regenerates the TypeScript bindings
```

End-to-end tests drive real browsers against a production build, at desktop, tablet and phone
sizes. They check accessibility with axe and fail on any error in the browser console:

```sh
pnpm --filter @doomscroll/app exec playwright install chromium   # once
pnpm --filter @doomscroll/app e2e
pnpm --filter @doomscroll/web e2e
```

Two more things CI checks:

- **Bindings.** After changing a Rust type marked `#[ts(export)]`, run `pnpm rust:test` and
  commit the changed files in `apps/app/src/lib/bindings/`. CI fails if they are stale.
- **Dependencies.** `cargo deny check` vets the licences and advisories of Rust dependencies
  against `deny.toml`.

The Git hooks format and lint what you commit, and check the commit message.

## Providers

Each provider lives in `crates/doomscroll-providers/src/<provider>/`. It builds the requests for
a feed and parses the answers into Doomscroll's own models. Its tests run against recorded,
anonymised answers in `crates/doomscroll-providers/tests/fixtures/`, so they never touch the
network:

```sh
cargo test -p doomscroll-providers
```

- **A provider broke:** [Fixing a provider](https://doomscroll.niessen.dev/docs/fixing-a-provider/)
  shows how to record a new answer, turn it into a failing test and fix the parser.
- **A new provider:** [Writing a provider](https://doomscroll.niessen.dev/docs/writing-a-provider/)
  walks through the `Provider` trait, sign-in and playback. Open a feature request first: a
  provider is a lasting commitment to keep it working.

Every day, CI also runs the provider check: every feed that works signed out, loaded the way the
app loads it, against the real sites. It opens an issue when a feed breaks. Run it yourself with
`cargo run -p doomscroll --example canary` (on a Linux server, under `xvfb-run -a`). With
`-- --signed-in` it loads the feeds as the accounts signed in to the app on your computer, which
is how to check a feed that needs an account.

Fixtures must not contain anything personal. Replace account names, IDs, cookies and tokens
before you commit one.

## Style

- TypeScript is strict, formatted by Prettier and linted by ESLint; Rust is formatted by rustfmt
  and linted by clippy. The hooks and CI enforce both, so there is no style to remember.
- Interface text lives in `apps/app/src/locales/`. Add every new string in English (`en.ts`)
  and German (`de.ts`); the types fail the build when a language misses a key.
- Every screen has to work at phone size and by keyboard. The e2e tests check both, with axe.
- Comments explain why, not what.

## Commits and pull requests

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), for example
`fix(tiktok): read the new cursor field`. Use one of these scopes when one fits: `app`, `ui`,
`core`, `net`, `providers`, `media`, `webbridge`, `web`, `docs`, `ci`, `deps`, `release`,
`tiktok`, `instagram`, `youtube`, `android`, `ios`. The types also make the
[releases](#releases): a `feat` or `fix` lands in the changelog and raises the version.

Keep a pull request to one change. Describe what changed, why, and how you checked it; the
pull request template asks for exactly that. Add tests for behaviour you change, and screenshots
for changes you can see.

## Releases

Releases are made by GitHub Actions; nobody tags or builds by hand.

**Pre-releases.** Every push to `main` that changes the app runs the
[Pre-release workflow](.github/workflows/prerelease.yml): every check, then the installers for
macOS, Windows and Linux, published as a GitHub pre-release. Its version is the next patch with
the run number, such as `0.2.1-57`. Pre-releases are for trying what the next release brings:
they are never marked latest, installed apps are never offered one, and the website keeps
offering the latest release. A pre-release updates itself to the next full release. Only the
newest three are kept.

**Releases.** [release-please](https://github.com/googleapis/release-please) reads the commit
messages on `main` and keeps one pull request open, titled like `chore(main): release 0.2.0`,
that raises the version and adds the release to `CHANGELOG.md`. The commit types
decide the version: a `fix` raises the patch, a `feat` the minor version, and a breaking change
(`feat!:` or a `BREAKING CHANGE:` footer) the minor version too until 1.0, the major one after.
Features, fixes, performance work, reverts and documentation are listed in the changelog; other
types are not.

A maintainer makes a release by merging that pull request. The
[Release Please workflow](.github/workflows/release-please.yml) then:

1. tags the merge `vX.Y.Z` and creates the release as a draft, with its changelog as the notes;
2. runs the [Release workflow](.github/workflows/release.yml), which builds the installers from
   the tag into the draft and, once every one is uploaded, publishes it as the latest release;
3. offers it to installed apps ([publish.yml](.github/workflows/publish.yml) writes
   `latest.json`) and rebuilds the website, which offers its downloads.

The release pull request is opened by GitHub Actions, which starts no workflow for it, so the
Release Please workflow starts CI on its branch itself: the checks `main` requires report on it
like on any other pull request. Merging it makes no pre-release. If a build fails, the draft
stays: use **Re-run failed jobs**. To build an existing tag again, run **Actions → Release → Run
workflow** on `main` with the tag and its version.

Edit the notes on GitHub after publishing if they need it: installed apps get the edited notes.
To give a release a version of your own, put `Release-As: 1.0.0` in the body of a commit on
`main`.

The version is written down in `apps/app/package.json`, `Cargo.toml` and `Cargo.lock`
([release-please-config.json](release-please-config.json)); the last released one is in
`.release-please-manifest.json`. `node scripts/version.ts` sets the version of a pre-release in
the same files; run it without arguments to see how.

### The update signing key

Released apps install an update only when it is signed with the project's key. The key is made
once, and its private half never leaves the maintainers and the repository's secrets:

```sh
pnpm --filter @doomscroll/app tauri signer generate -w ~/.tauri/doomscroll.key
```

- Put the public key in `plugins.updater.pubkey` in `apps/app/src-tauri/tauri.conf.json`.
- Add the private key and its password as the repository secrets `TAURI_SIGNING_PRIVATE_KEY`
  and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Without a public key, releases and pre-releases are built without update files and the apps never look for
updates. **Keep a backup of the private key:** without it, no installed copy can be updated
again, and every user has to download the next version by hand.

## Licence

Doomscroll is under the [MIT License](LICENSE). By contributing, you agree that your
contributions are licensed under the same terms.
