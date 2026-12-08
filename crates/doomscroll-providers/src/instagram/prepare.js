// Runs inside the hidden Instagram page before each API request. The page
// bridge calls it as `(source)(req)` (see `BridgeRequest::prepare`); the page
// itself is never shown. `req` is { url, method, headers, body }.
//
// Adds the headers Instagram's own web client sends.
// eslint-disable-next-line no-unused-vars -- invoked by the page bridge
async function prepare(req) {
  const headers = { ...(req.headers ?? {}) };
  const csrf = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  if (csrf) headers['x-csrftoken'] = decodeURIComponent(csrf[1]);
  headers['x-ig-app-id'] = headers['x-ig-app-id'] ?? '936619743392459';
  headers['x-requested-with'] = 'XMLHttpRequest';
  headers['x-asbd-id'] = headers['x-asbd-id'] ?? '359341';
  const claim = sessionStorage.getItem('www-claim-v2');
  if (claim) headers['x-ig-www-claim'] = claim;
  return { ...req, headers };
}
