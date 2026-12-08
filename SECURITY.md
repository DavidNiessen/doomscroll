# Security policy

Doomscroll holds your sign-ins to TikTok, Instagram and YouTube, and it installs updates of
itself. Problems in either are taken seriously, and so is anything that breaks the
[privacy promises](https://davidniessen.github.io/doomscroll/docs/privacy/).

## Reporting a vulnerability

**Please do not open a public issue for a security problem.** Report it privately through
GitHub instead: on the repository's **Security** tab, choose
[**Report a vulnerability**](https://github.com/DavidNiessen/doomscroll/security/advisories/new).
Only the maintainers see the report, and we can work on a fix and an advisory together there.

Please include:

- what an attacker could do, and what they need for it (a malicious website, a crafted feed
  item, access to the computer…);
- the steps to reproduce it, or a proof of concept;
- the Doomscroll version (**Settings → About**) and your system.

You will hear back within a week. Once a fix is released, the advisory is published and you are
credited, unless you prefer not to be.

## Supported versions

Only the [latest release](https://github.com/DavidNiessen/doomscroll/releases/latest) gets
security fixes. Released apps update themselves, so a fix reaches users as the next version.

## What matters most

These are the parts where a flaw does the most harm:

- **Provider sign-ins.** Each account's cookies live in a private web view profile on the device.
  They must only ever be sent to that provider and the servers it delivers media from: never to
  another provider, never to the interface, never anywhere else.
- **The media proxy** (`crates/doomscroll-media`). The interface plays videos through
  `dsmedia://` URLs, and the proxy adds the account's cookies and `Referer`. It must only
  fetch from the provider's allowed hosts, so a crafted feed item cannot use it to send cookies
  elsewhere or to reach the local network.
- **The page bridge** (`plugins/tauri-plugin-webbridge`). Hidden web views run requests on the
  providers' own websites. Nothing those websites do may reach the app's commands, and only JSON
  may come back.
- **Untrusted content.** Captions, names, hashtags and release notes come from the network. The
  interface must render them as text, never as HTML, and must not load anything a feed item
  points to except through the media proxy.
- **Links the app opens.** The app opens only HTTPS pages of the providers and of the project
  itself in the browser (`open_in_browser` in `apps/app/src-tauri/src/commands.rs`).
- **Updates.** An update is installed only when it is signed with the project's key and its
  version is newer than the installed one. A way around either check is a vulnerability.
- **The YouTube embed page** (`apps/app/src/embed/page.ts`) and the server that hands it out on
  `127.0.0.1` (`apps/app/src-tauri/src/embed.rs`). The page talks to the app with the messages
  in `packages/embed-protocol`, takes commands only from the window that frames it, and must
  never do more than play the one public video it was given. The server must answer nothing but
  reads of that page, and only requests addressed to its own port.
- **The app's permissions.** The Tauri capabilities in `apps/app/src-tauri/capabilities` and the
  content security policy in `tauri.conf.json` are kept as narrow as the app allows.

Out of scope: a provider's own security, and anything that needs an attacker who already controls
your user account on the computer.
