// Runs inside the hidden TikTok page after TikTok refused a request. The
// page bridge calls it as `(source)()`; the page itself is never shown.
//
// Tells whether the page is showing TikTok's "verify you are human" check:
// TikTok refuses API requests while it waits for that check to be solved,
// and the API answer alone looks the same as any other refusal. The check
// is a modal (or an iframe in one) whose id or class names "captcha";
// matching that name rather than one exact selector survives TikTok's
// frequent renames.
//
// It also describes the page for the log, so a refusal can be diagnosed:
// whether the security SDK is there and the page has its msToken, which
// signatures our last request carried, which parameters it carried more
// than once (TikTok refuses a request with two `msToken`s), and which
// parameters the page's own request had that ours lacked, and the reverse.
// Only names, counts and flags, never values.
// eslint-disable-next-line no-unused-vars -- invoked by the page bridge
function inspectRefusal() {
  const candidates = document.querySelectorAll(
    '[id*="captcha" i], [class*="captcha" i], iframe[src*="captcha" i], iframe[src*="verify" i]',
  );
  const verification = [...candidates].some((element) => {
    if (element.getClientRects().length === 0) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
  });

  // As in prepare.js: what the security SDK adds, and what describes one
  // request, not the browser.
  const isSdks = (key) => /^X-/i.test(key) || key === 'msToken' || key === '_signature';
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
  const browserKeys = (url) =>
    new Set([...url.searchParams.keys()].filter((key) => !isSdks(key) && !PER_REQUEST.has(key)));

  const sent = window.__doomscroll?.sent ?? [];
  const ours = (name) => sent.some((url) => name.startsWith(url));
  const requests = performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => name.includes('/api/'));
  const lastName = requests.findLast(ours) ?? requests.at(-1);
  const last = lastName ? new URL(lastName, location.origin) : null;

  const own = requests.filter((name) => !ours(name)).map((name) => new URL(name, location.origin));
  const template = last
    ? (own.findLast((url) => url.pathname === last.pathname) ??
      own.findLast((url) => url.pathname.includes('item_list')) ??
      own.at(-1))
    : undefined;

  const sentKeys = last ? [...last.searchParams.keys()] : [];
  const signatures = [...new Set(sentKeys.filter(isSdks))];
  const repeated = [...new Set(sentKeys.filter((key, index) => sentKeys.indexOf(key) !== index))];
  const ourKeys = last ? browserKeys(last) : new Set();
  const theirKeys = template ? browserKeys(template) : new Set();

  let deviceId = false;
  try {
    const data = JSON.parse(
      document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent ?? '{}',
    );
    deviceId = Boolean(data.__DEFAULT_SCOPE__?.['webapp.app-context']?.wid);
  } catch {
    // Reported as missing.
  }

  return {
    verification,
    sdk: typeof window.byted_acrawler?.frontierSign === 'function',
    msToken: /(?:^|;\s*)msToken=/.test(document.cookie),
    lastRequest: last ? last.pathname : null,
    signatures,
    repeated,
    parameters: sentKeys.length,
    template: template ? template.pathname : null,
    missing: template ? [...theirKeys].filter((key) => !ourKeys.has(key)) : [],
    extra: template ? [...ourKeys].filter((key) => !theirKeys.has(key)) : [],
    deviceId,
  };
}
