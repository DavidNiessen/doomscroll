// Runs inside the hidden TikTok page before each API request. The page
// bridge calls it as `(source)(req)` (see `BridgeRequest::prepare`); the page
// itself is never shown. `req` is { url, method, headers, body }.
//
// Fills in the browser fingerprint parameters TikTok's web client sends. The
// request goes out as an XMLHttpRequest, like TikTok's own client's, so the
// security SDK's hook signs it; for any other transport this script signs
// it with the SDK itself.
// eslint-disable-next-line no-unused-vars -- invoked by the page bridge
async function prepare(req) {
  // The security SDK loads after the page and TikTok refuses what it did
  // not sign, so the first requests of a fresh page wait for it. Should
  // TikTok rename it, the request still goes out after the wait: the SDK's
  // own fetch hook may sign it, and a refusal is reported either way.
  const SDK_WAIT_MS = 10000;
  const sdk = () => window.byted_acrawler?.frontierSign;
  for (let waited = 0; typeof sdk() !== 'function' && waited < SDK_WAIT_MS; waited += 100) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const url = new URL(req.url, location.origin);
  const params = url.searchParams;
  const fill = (key, value) => {
    if (!params.has(key) && value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  };

  fill('browser_language', navigator.language);
  fill('browser_platform', navigator.platform);
  fill('browser_name', navigator.appCodeName);
  fill('browser_version', navigator.appVersion);
  fill('browser_online', navigator.onLine);
  fill('cookie_enabled', navigator.cookieEnabled);
  fill('screen_width', screen.width);
  fill('screen_height', screen.height);
  fill('history_len', history.length);
  fill('tz_name', Intl.DateTimeFormat().resolvedOptions().timeZone);

  try {
    const data = JSON.parse(
      document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent ?? '{}',
    );
    const context = data.__DEFAULT_SCOPE__?.['webapp.app-context'] ?? {};
    fill('device_id', context.wid);
    fill('region', context.region);
    fill('priority_region', context.region);
    fill('app_language', context.language);
    fill('webcast_language', context.language);
    fill('odinId', context.odinId);
  } catch {
    // The page layout changed; TikTok still answers without these.
  }

  const token = document.cookie.match(/(?:^|;\s*)msToken=([^;]+)/);
  if (token) fill('msToken', decodeURIComponent(token[1]));

  const signer = sdk();
  if (req.transport !== 'xhr' && typeof signer === 'function' && !params.has('X-Bogus')) {
    try {
      const signature = signer(params.toString());
      if (signature && signature['X-Bogus']) params.set('X-Bogus', signature['X-Bogus']);
    } catch {
      // Leave it to the SDK's own hooks.
    }
  }

  return { ...req, url: url.toString() };
}
