// Runs inside the hidden Instagram page before each API request. The page
// bridge calls it as `(source)(req)` (see `BridgeRequest::prepare`); the page
// itself is never shown. `req` is { url, method, headers, body }, with
// `headers` a list of [name, value] pairs.
//
// Adds the headers Instagram's own web client sends.
// eslint-disable-next-line no-unused-vars -- invoked by the page bridge
async function prepare(req) {
  const headers = new Headers(req.headers ?? []);
  const csrf = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  if (csrf) headers.set('x-csrftoken', decodeURIComponent(csrf[1]));
  if (!headers.has('x-ig-app-id')) headers.set('x-ig-app-id', '936619743392459');
  headers.set('x-requested-with', 'XMLHttpRequest');
  if (!headers.has('x-asbd-id')) headers.set('x-asbd-id', '359341');
  const claim = sessionStorage.getItem('www-claim-v2');
  if (claim) headers.set('x-ig-www-claim', claim);
  return { ...req, headers: [...headers] };
}
