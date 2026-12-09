// Runs inside the hidden Instagram page before each API request. The page
// bridge calls it as `(source)(req)` (see `BridgeRequest::prepare`); the page
// itself is never shown. `req` is { url, method, headers, body }, with
// `headers` a list of [name, value] pairs and a form `body` URL-encoded.
//
// Adds the headers Instagram's own web client sends. A GraphQL query also
// gets the page's request tokens, which only the page knows, and goes where
// the page sends its own queries: Instagram's web client is configured with
// its GraphQL endpoint (`RelayAPIConfigDefaults`), which is not the same for
// every visitor, and a query sent to the other one is refused.
// eslint-disable-next-line no-unused-vars -- invoked by the page bridge
async function prepare(req) {
  const headers = new Headers(req.headers ?? []);
  const csrf = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  if (csrf) headers.set('x-csrftoken', decodeURIComponent(csrf[1]));
  // How the page's own client is set up, if the page says.
  let relay = null;
  try {
    relay = window.require('RelayAPIConfigDefaults') ?? null;
  } catch {
    // Not a page with Instagram's modules.
  }
  for (const [name, value] of Object.entries(relay?.customHeaders ?? {})) {
    if (typeof value === 'string' && !headers.has(name)) headers.set(name, value);
  }
  if (!headers.has('x-ig-app-id')) headers.set('x-ig-app-id', '936619743392459');
  headers.set('x-requested-with', 'XMLHttpRequest');
  if (!headers.has('x-asbd-id')) headers.set('x-asbd-id', '359341');
  const claim = sessionStorage.getItem('www-claim-v2');
  if (claim) headers.set('x-ig-www-claim', claim);

  let body = req.body;
  let url = req.url;
  const path = new URL(req.url, location.origin).pathname;
  if (/^\/(?:graphql\/query|api\/graphql)\/?$/.test(path) && typeof body === 'string') {
    if (typeof relay?.graphURI === 'string' && relay.graphURI.startsWith('/')) {
      const own = new URL(relay.graphURI, location.origin);
      if (own.origin === location.origin) url = own.toString();
    }
    const form = new URLSearchParams(body);
    // A module of the page's, or failing that the value the page's HTML
    // was served with.
    const fromPage = (module, read, pattern) => {
      try {
        const value = read(window.require(module));
        if (value) return String(value);
      } catch {
        // Not loaded under that name.
      }
      const match = document.documentElement.innerHTML.match(pattern);
      return match ? match[1] : null;
    };
    const set = (key, value) => {
      if (value !== null && value !== undefined && !form.has(key)) form.set(key, String(value));
    };
    const dtsg = fromPage(
      'DTSGInitialData',
      (data) => data.token,
      /"DTSGInitialData",\[\],\{"token":"([^"]+)"/,
    );
    const lsd = fromPage('LSD', (data) => data.token, /"LSD",\[\],\{"token":"([^"]+)"/);
    const user = fromPage(
      'CurrentUserInitialData',
      (data) => data.USER_ID,
      /"CurrentUserInitialData",\[\],\{[^}]*?"USER_ID":"(\d+)"/,
    );
    set('av', user);
    set('__user', user ?? '0');
    set('__a', 1);
    set('__comet_req', 7);
    set('fb_dtsg', dtsg);
    set('lsd', lsd);
    if (dtsg) {
      // Facebook's check value: "2" and the sum of the token's char codes.
      set('jazoest', `2${[...dtsg].reduce((sum, char) => sum + char.charCodeAt(0), 0)}`);
    }
    set('fb_api_caller_class', 'RelayModern');
    set('server_timestamps', true);
    if (lsd) headers.set('x-fb-lsd', lsd);
    const name = form.get('fb_api_req_friendly_name');
    if (name) headers.set('x-fb-friendly-name', name);
    body = form.toString();
  }

  return { ...req, url, headers: [...headers], body };
}
