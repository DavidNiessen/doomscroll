// Runs a request inside the bridge page with the page's own `fetch`, or its
// `XMLHttpRequest` when `request.transport` is "xhr", so the site's scripts
// see (and sign) it like one of their own. Every platform
// evaluates `(source)(request, prepare)` natively, which is exempt from the
// page's Content Security Policy, and receives the resolved result object:
// `{ ok: { status, url, headers, body } }`, `{ prepare: message }` when the
// prepare function threw (the request was not sent), or `{ error: message }`.
// eslint-disable-next-line no-unused-vars -- invoked by the plugin
async function webbridgeFetch(request, prepare) {
  let req = request;
  if (typeof prepare === 'function') {
    try {
      req = (await prepare(req)) ?? req;
    } catch (error) {
      return { prepare: String(error?.message ?? error) };
    }
  }
  try {
    if (req.transport === 'xhr') {
      return { ok: await new Promise((resolve, reject) => sendXhr(req, resolve, reject)) };
    }
    const response = await window.fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body ?? undefined,
      credentials: 'include',
      cache: 'no-store',
    });
    const headers = [];
    response.headers.forEach((value, name) => headers.push([name, value]));
    return {
      ok: { status: response.status, url: response.url, headers, body: await response.text() },
    };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }

  function sendXhr(request, resolve, reject) {
    const xhr = new XMLHttpRequest();
    xhr.open(request.method, request.url, true);
    xhr.withCredentials = true;
    new Headers(request.headers ?? []).forEach((value, name) => xhr.setRequestHeader(name, value));
    xhr.onload = () => {
      const headers = xhr
        .getAllResponseHeaders()
        .trim()
        .split(/[\r\n]+/)
        .filter(Boolean)
        .map((line) => {
          const colon = line.indexOf(':');
          return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
        });
      resolve({
        status: xhr.status,
        url: xhr.responseURL || request.url,
        headers,
        body: xhr.responseText,
      });
    };
    // Like `fetch`, which rejects with a TypeError on network failures.
    xhr.onerror = () => reject(new TypeError('Failed to fetch'));
    xhr.onabort = () => reject(new TypeError('The request was aborted'));
    xhr.send(request.body ?? null);
  }
}
