// Runs a request inside the bridge page with the page's own `fetch`, so the
// site's scripts see (and sign) it like one of their own. Every platform
// evaluates `(source)(request, prepare)` natively, which is exempt from the
// page's Content Security Policy, and receives the resolved result object:
// `{ ok: { status, url, headers, body } }` or `{ error: message }`.
// eslint-disable-next-line no-unused-vars -- invoked by the plugin
async function webbridgeFetch(request, prepare) {
  try {
    let req = request;
    if (typeof prepare === 'function') {
      req = (await prepare(req)) ?? req;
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
}
