// Runs inside the hidden TikTok page before each API request. The page
// bridge calls it as `(source)(req)` (see `BridgeRequest::prepare`); the page
// itself is never shown. `req` is { url, method, headers, body, transport }.
//
// TikTok's web client describes the browser in about forty query parameters
// of every API request, and the set changes without notice. So rather than
// keep a list of its own, this script copies the parameters of a request the
// page itself made, and only fills in what that request did not have.
//
// The request then goes out through the page's own `fetch`, like TikTok's
// client's. TikTok's security SDK hooks `fetch` and adds the session token
// (`msToken`) and the signatures (`X-Bogus`, `X-Gnarly`, ...) to every API
// request by itself. They must be left to it: a request that already has an
// `msToken` leaves the hook with two, and TikTok answers such a request with
// an empty envelope, without any videos.
// eslint-disable-next-line no-unused-vars -- invoked by the page bridge
async function prepare(req) {
  // The security SDK loads after the page and TikTok refuses what it did
  // not sign, so the first requests of a fresh page wait for it. Should
  // TikTok rename it, the request still goes out after the wait: a refusal
  // is reported either way.
  const SDK_WAIT_MS = 10000;
  const sdkLoaded = () => typeof window.byted_acrawler?.frontierSign === 'function';
  for (let waited = 0; !sdkLoaded() && waited < SDK_WAIT_MS; waited += 100) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  // What the security SDK adds to a request: never ours to send.
  const isSdks = (key) => /^X-/i.test(key) || key === 'msToken' || key === '_signature';
  // Parameters that describe one request rather than the browser: never
  // copied from another request.
  const PER_REQUEST = new Set([
    'count',
    'cursor',
    'offset',
    'challengeID',
    'challengeName',
    'secUid',
    'uniqueId',
    'keyword',
    'search_id',
    'itemID',
    'pullType',
    'from_page',
    'coverFormat',
    'categoryType',
    'needPinnedItemIds',
    'post_item_list_request_type',
    'insertedItemID',
    'web_search_code',
  ]);

  const url = new URL(req.url, location.origin);
  const params = url.searchParams;
  for (const key of [...params.keys()]) {
    if (isSdks(key)) params.delete(key);
  }
  const fill = (key, value) => {
    if (!params.has(key) && value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  };

  // The bridge's own requests show up among the page's too; remember them,
  // so only TikTok's own are copied. The SDK adds to the end of a request,
  // so a request of ours still starts with what was sent.
  const state = (window.__doomscroll ??= { sent: [] });
  const ours = (name) => state.sent.some((sent) => name.startsWith(sent));
  const own = performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => name.includes('/api/') && !ours(name))
    .map((name) => new URL(name, location.origin))
    .filter((candidate) => candidate.origin === url.origin && candidate.searchParams.has('aid'));
  // The same endpoint is the closest match, then any item list, then any
  // API request.
  const template =
    own.findLast((candidate) => candidate.pathname === url.pathname) ??
    own.findLast((candidate) => candidate.pathname.includes('item_list')) ??
    own.at(-1);
  if (template) {
    for (const [key, value] of template.searchParams) {
      if (!isSdks(key) && !PER_REQUEST.has(key)) fill(key, value);
    }
  }

  // What the page's own request would have said, for a page that has not
  // made one yet.
  const platform = navigator.platform.toLowerCase();
  fill('app_name', 'tiktok_web');
  fill('channel', 'tiktok_web');
  fill('device_platform', 'web_pc');
  fill('os', platform.startsWith('win') ? 'windows' : platform.startsWith('mac') ? 'mac' : 'linux');
  fill('focus_state', document.hasFocus?.() ?? true);
  fill('is_fullscreen', Boolean(document.fullscreenElement));
  fill('is_page_visible', document.visibilityState !== 'hidden');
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
    const signedIn = Boolean(context.user?.uid);
    fill('device_id', context.wid);
    fill('region', context.region);
    fill('priority_region', signedIn ? context.region : undefined);
    fill('app_language', context.language);
    fill('webcast_language', context.language);
    fill('language', context.language);
    fill('odinId', context.odinId);
    fill('user_is_login', signedIn);
    fill('data_collection_enabled', signedIn);
  } catch {
    // The page layout changed; the copied parameters still apply.
  }
  fill('language', navigator.language.split('-')[0]);

  const prepared = url.toString();
  state.sent = [...state.sent.slice(-49), prepared];
  return { ...req, url: prepared };
}
