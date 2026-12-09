<div align="center">

<img src="assets/brand/logo.svg" alt="" width="96" height="96">

# Doomscroll

**Scroll TikTok, Instagram Reels and YouTube Shorts side by side, in one fast app of its own.**

[![Checks and pre-release on main](https://github.com/DavidNiessen/doomscroll/actions/workflows/prerelease.yml/badge.svg?branch=main)](https://github.com/DavidNiessen/doomscroll/actions/workflows/prerelease.yml)
[![Latest release](https://img.shields.io/github/v/release/DavidNiessen/doomscroll?label=release)](https://github.com/DavidNiessen/doomscroll/releases/latest)
[![MIT License](https://img.shields.io/github/license/DavidNiessen/doomscroll)](LICENSE)

[Website](https://doomscroll.niessen.dev/) ·
[Try it in your browser](https://doomscroll.niessen.dev/demo/) ·
[Documentation](https://doomscroll.niessen.dev/docs/) ·
[Download](https://github.com/DavidNiessen/doomscroll/releases/latest)

</div>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/screenshots/board-light.png">
  <img src="assets/screenshots/board-dark.png" alt="A Doomscroll board with four feeds side by side: two from TikTok, one from YouTube and one from Instagram, each with its own video, creator and caption.">
</picture>

## What it does

- **Several feeds at once.** A _board_ is a set of feeds you scroll side by side: two TikTok
  feeds next to a YouTube Shorts search and Instagram Reels, say. Mix providers, hashtags,
  creators and searches, and use the same provider as often as you like.
- **One player for everything.** Doomscroll fetches the videos itself and plays them in its own
  player, with the same controls and keyboard shortcuts for every provider. It never shows the
  providers' websites.
- **Signed in or not.** Most feeds work without an account. Sign in when you want your own
  recommendations; the sign-in stays on your device. An incognito feed leaves nothing in
  your history.
- **On your side.** Filters that apply to every feed, a library of saved videos and a history
  only you can see, and optional daily limits, break reminders and screen-time stats.
- **Fits any window.** As many columns as the window holds on a desktop; on a narrow window, one
  feed at a time with a swipe between them.

There are no servers and no accounts of our own, no analytics and no crash reports: everything
Doomscroll stores stays on your device. [Privacy](https://doomscroll.niessen.dev/docs/privacy/)
lists what goes over the network, and to whom.

## Install

Download the installer for your system from the
[latest release](https://github.com/DavidNiessen/doomscroll/releases/latest):

| System  | Download                                                | Needs                       |
| ------- | ------------------------------------------------------- | --------------------------- |
| macOS   | `.dmg`, for Apple silicon and Intel                     | macOS 11 Big Sur or later   |
| Windows | `-setup.exe` or `.msi`                                  | Windows 10 or later, 64-bit |
| Linux   | `.AppImage`, `.deb` (Debian, Ubuntu) or `.rpm` (Fedora) | WebKitGTK 4.1               |

Released builds update themselves from signed GitHub releases.
Want the newest work before it is released? Every change to `main` is published as a
[pre-release](https://github.com/DavidNiessen/doomscroll/releases), such as `0.2.1-57`; it
updates itself to the next full release.
[Install](https://doomscroll.niessen.dev/docs/install/) walks through each system,
and [Your first board](https://doomscroll.niessen.dev/docs/first-board/) gets you
scrolling in a minute.

## Build from source

You need [Node.js](https://nodejs.org) 22.12 or later, [pnpm](https://pnpm.io) 10,
[Rust](https://rustup.rs) through `rustup` (the repository pins its version) and the
[system packages Tauri needs](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/DavidNiessen/doomscroll.git
cd doomscroll
pnpm install
pnpm --filter @doomscroll/app tauri build
```

The installers land in `target/release/bundle/`. A build of your own never updates itself.

## Development

```sh
pnpm dev       # the app, with hot reloading
pnpm dev:ui    # the interface alone in a browser, on a mock backend: no Rust needed
pnpm dev:web   # the website and the docs
pnpm check     # formatting, lint, types and unit tests
```

| Path                             | What it is                                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------- |
| `apps/app`                       | The React interface (`src`), the YouTube embed page (`embed`) and the Tauri app (`src-tauri`) |
| `apps/web`                       | The website: landing page, docs and the demo                                                  |
| `crates/doomscroll-core`         | Models, the provider abstraction, the feed engine, SQLite storage                             |
| `crates/doomscroll-providers`    | TikTok, Instagram and YouTube adapters, with fixture tests                                    |
| `crates/doomscroll-media`        | The media proxy: streaming, caching and preloading videos                                     |
| `crates/doomscroll-net`          | The HTTP client and cookie jar                                                                |
| `plugins/tauri-plugin-webbridge` | Hidden provider pages and sign-in windows                                                     |
| `packages/tokens`                | Design tokens shared by the app and the website                                               |
| `packages/embed-protocol`        | Messages between the app and the YouTube embed page                                           |

[CONTRIBUTING.md](CONTRIBUTING.md) has everything else: the checks CI runs, how a provider
works, how to fix one that broke, and how releases are made. The
[architecture](https://doomscroll.niessen.dev/docs/architecture/) page explains how
the pieces fit together.

## When a feed stops working

TikTok, Instagram and YouTube change their websites without notice, and a feed can stop loading
until Doomscroll catches up. Check the
[open issues](https://github.com/DavidNiessen/doomscroll/issues), and if nobody reported it yet,
use the [provider form](https://github.com/DavidNiessen/doomscroll/issues/new?template=provider-broken.yml).
Fixes are often small: [Fixing a provider](https://doomscroll.niessen.dev/docs/fixing-a-provider/)
shows how.

## Contributing, support and security

- [CONTRIBUTING.md](CONTRIBUTING.md): set up, make a change and open a pull request.
- [SUPPORT.md](SUPPORT.md): where to ask questions and report problems.
- [SECURITY.md](SECURITY.md): report a vulnerability privately, never in a public issue.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md): how we treat each other here.

## Legal

Doomscroll is not affiliated with, endorsed by or sponsored by TikTok, Instagram, Meta, YouTube
or Google. It reads the same data their websites use, and you are responsible for following
each platform's terms. See [Legal](https://doomscroll.niessen.dev/docs/legal/).

Doomscroll is free software under the [MIT License](LICENSE).
