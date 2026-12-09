// Runs inside the hidden TikTok page before each API request. The page
// bridge calls it as `(source)(req)` (see `BridgeRequest::prepare`); the page
// itself is never shown. `req` is { url, method, headers, body, transport }.
//
// TikTok answers item lists only to requests that look exactly like its own
// web client's, about forty query parameters, and the set changes without
// notice. So rather than keep a list of its own, this script copies the
// parameters of a request the page itself made, and only fills in what that
// request did not have. The request goes out as an XMLHttpRequest, like
// TikTok's own client's, so the security SDK's hook signs it; for any other
// transport this script signs it with the SDK itself.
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

  // Parameters that describe one request rather than the browser: never
  // copied from another request. Signatures and the token are the SDK's.
  const PER_REQUEST = new Set([
    'msToken',
    '_signature',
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
  const isSignature = (key) => /^X-/i.test(key);

  const url = new URL(req.url, location.origin);
  const params = url.searchParams;
  const fill = (key, value) => {
    if (!params.has(key) && value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  };

  // The bridge's own requests show up among the page's too; remember them,
  // so only TikTok's own are copied.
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
      if (!isSignature(key) && !PER_REQUEST.has(key)) fill(key, value);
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
  fill('data_collection_enabled', true);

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
    fill('language', context.language);
    fill('odinId', context.odinId);
    fill('user_is_login', Boolean(context.user?.uid));
  } catch {
    // The page layout changed; the copied parameters still apply.
  }

  const cookie = (name) => {
    const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? decodeURIComponent(match[1]) : undefined;
  };
  fill('language', navigator.language.split('-')[0]);
  fill('verifyFp', cookie('s_v_web_id'));
  fill('msToken', cookie('msToken'));

  const signer = sdk();
  if (req.transport !== 'xhr' && typeof signer === 'function' && !params.has('X-Bogus')) {
    try {
      const signature = signer(params.toString());
      if (signature && signature['X-Bogus']) params.set('X-Bogus', signature['X-Bogus']);
    } catch {
      // Leave it to the SDK's own hooks.
    }
  }

  const prepared = url.toString();
  state.sent = [...state.sent.slice(-49), prepared];
  return { ...req, url: prepared };
}
