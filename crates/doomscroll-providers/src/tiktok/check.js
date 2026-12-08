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
// whether the security SDK is there, whether the page has its msToken, and
// which signature parameters the last API request carried. Only names and
// flags, never values.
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

  const requests = performance
    .getEntriesByType('resource')
    .filter((entry) => entry.name.includes('/api/'));
  const last = requests.at(-1);
  const signatures = last
    ? [...new URL(last.name).searchParams.keys()].filter((key) => /^X-/i.test(key))
    : [];

  return {
    verification,
    sdk: typeof window.byted_acrawler?.frontierSign === 'function',
    msToken: /(?:^|;\s*)msToken=/.test(document.cookie),
    lastRequest: last ? new URL(last.name).pathname : null,
    signatures,
  };
}
