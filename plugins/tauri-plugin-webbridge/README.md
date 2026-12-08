# tauri-plugin-webbridge

Hidden webview sessions that run HTTP requests inside a website's own page
context, for Tauri 2 on desktop, Android and iOS.

Some sites only answer API requests that their own page scripts signed.
Instead of reimplementing those scripts, a bridge session loads the site in a
webview that is never shown and runs `fetch` inside it, so the site's code
attaches whatever it would attach to its own requests. Only data comes back;
nothing of the site is displayed.

The plugin also opens sign-in windows that share a persistent profile with
the hidden sessions, and reads a profile's cookies so other HTTP clients can
act as the same session.

Doomscroll uses it to load provider feeds into its own interface. It has no
Doomscroll-specific code.

## Usage

The plugin has a Rust API only. App windows get no access to it.

```rust
use std::time::Duration;
use tauri_plugin_webbridge::{FetchRequest, Profile, SessionOptions, WebBridgeExt};

tauri::Builder::default()
    .plugin(tauri_plugin_webbridge::init())
    .setup(|app| {
        let app = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            let bridge = app.webbridge();
            let url = "https://www.example.com/".parse().unwrap();
            let session = bridge.open(SessionOptions::new(url, Profile::Ephemeral)).await?;
            let response = bridge
                .fetch(
                    &session,
                    FetchRequest::get("https://www.example.com/api/items"),
                    None,
                    Duration::from_secs(20),
                )
                .await?;
            println!("{} {}", response.status, response.body);
            bridge.close(&session);
            Ok::<_, tauri_plugin_webbridge::Error>(())
        });
        Ok(())
    })
```

### Prepare scripts

`fetch` takes an optional _prepare script_: the JavaScript source of one
(possibly async) function. It receives the request (`{ url, method, headers,
body }`) and returns the request to send, for example with parameters only
the page knows. The plugin evaluates it as `(source)(request)`, so a function
declaration or an arrow function both work. Leading comments are fine; a
trailing semicolon is not.

### Profiles

- `Profile::Ephemeral` keeps cookies and storage in memory only.
- `Profile::Persistent { id }` stores them on disk, shared by every webview
  with the same id. Sign in with `login`, then open sessions with the same
  profile to act as that account. `clear_profile` deletes everything.

## Security model

- Bridge webviews are created by the plugin and never shown. They cannot open
  new windows or start downloads, and main-frame navigation is limited to the
  session's `allowed_hosts` over HTTPS.
- Scripts are evaluated through the native webview API, so they run whatever
  the page's Content Security Policy says. They run in the page's own
  JavaScript world, so the site can observe them. That is the point: the
  site's own code must see and sign the requests. Treat everything a page
  returns as untrusted data.
- On desktop, pages answer through the plugin's `respond` command. The plugin
  grants it at runtime, only to its own webviews and only on the session's
  hosts, and every answer must echo a random per-request nonce. App windows
  are not granted the command.
- On Android, pages answer through a `WebMessageListener` restricted to the
  session's origins. On iOS, `callAsyncJavaScript` returns the result directly.
- Cookie values never appear in `Debug` output.

## Platform notes

| Platform | Hidden page            | Persistent profiles                          |
| -------- | ---------------------- | -------------------------------------------- |
| macOS    | hidden `WebviewWindow` | isolated on macOS 14+                        |
| Windows  | hidden `WebviewWindow` | isolated (WebView2 101+)                     |
| Linux    | hidden `WebviewWindow` | isolated (data directory per profile)        |
| Android  | off-screen `WebView`   | isolated with a multi-profile System WebView |
| iOS      | off-screen `WKWebView` | isolated on iOS 17+                          |

Where isolation is unavailable, persistent profiles fall back to the app's
default store: one account per site.

- **Android** needs a System WebView with `WEB_MESSAGE_LISTENER` support
  (WebView 82+). `cookies` cannot read cookie attributes there, only names
  and values.
- Tauri's `app.security.freezePrototype` option freezes `Object.prototype` in
  every webview, including bridge pages, which breaks many sites. Disable it
  and freeze the prototype in your own frontend instead (Doomscroll does this
  in `apps/app/src/harden.ts`).

## Development

- `cargo test -p tauri-plugin-webbridge` runs the Rust tests; the in-page
  `fetch.js` is tested under Node when Node is installed.
- The Android module builds on its own:
  `cd android && ./gradlew assembleDebug lintDebug`. It needs the Tauri
  Android library in `android/.tauri/tauri-api`, which the build script copies
  there whenever cargo builds the plugin for Android.
- The iOS package needs Xcode and the Tauri iOS library in `.tauri/tauri-api`,
  which the build script copies there when building for iOS.
