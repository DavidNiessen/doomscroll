// Runs inside the hidden Instagram page. The page bridge calls it as
// `(source)()`; the page itself is never shown.
//
// Finds the GraphQL query Instagram's web client loads the Reels tab with.
// Instagram identifies its queries by a number (the `doc_id`) that changes
// every few weeks, so it is looked up in Instagram's own code each time the
// app needs it rather than kept in the app. Instagram's code is a set of
// modules: `<Query>_instagramRelayOperation` exports the query's number and
// `<Query>.graphql` describes the query, its arguments among it.
//
// It looks, in order:
// 1. at the modules the page has already loaded (`window.require`);
// 2. in the text of the script bundles the page loaded;
// 3. in the bundles the Reels page (`/reels/`) asks for.
//
// It returns { docId, name, arguments, found, tried }: `found` says which
// way worked (null if none), `tried` what was looked at, for the log.
// eslint-disable-next-line no-unused-vars -- invoked by the page bridge
async function findReelsQuery() {
  // Known names first, best first; any other Clips query found in the code
  // comes after them.
  const KNOWN = [
    'PolarisClipsTabDesktopPaginationQuery',
    'PolarisClipsTabDesktopContainerQuery',
    'PolarisClipsTabDesktopRootQuery',
    'PolarisClipsTabPaginationQuery',
  ];
  // The bridge gives up on a script after 10 s; answer before that with
  // whatever was found.
  const deadline = Date.now() + 8000;
  const MAX_BUNDLES = 80;
  const tried = { modules: [], bundles: 0, reelsPage: false, candidates: [] };

  const score = (name) => {
    const known = KNOWN.indexOf(name);
    if (known >= 0) return known;
    return KNOWN.length + (/Pagination/.test(name) ? 0 : 1) + (/Desktop/.test(name) ? 0 : 2);
  };
  const best = (found) =>
    found.sort((a, b) => score(a.name) - score(b.name)).find((query) => query.docId) ?? null;

  // 1. Modules the page has loaded.
  const loaded = [];
  if (typeof window.require === 'function') {
    for (const name of KNOWN) {
      tried.modules.push(name);
      let docId = null;
      let args = null;
      try {
        const operation = window.require(`${name}_instagramRelayOperation`);
        if (/^\d+$/.test(String(operation))) docId = String(operation);
      } catch {
        // Not loaded (yet) in this page.
      }
      try {
        const query = window.require(`${name}.graphql`);
        docId ??= /^\d+$/.test(String(query?.params?.id)) ? String(query.params.id) : null;
        const definitions =
          query?.fragment?.argumentDefinitions ?? query?.operation?.argumentDefinitions ?? [];
        args = definitions.map((definition) => definition.name).filter(Boolean);
      } catch {
        // Not loaded either.
      }
      if (docId) loaded.push({ name, docId, arguments: args });
    }
  }
  const fromModules = best(loaded);
  if (fromModules) return { ...fromModules, found: 'modules', tried };

  // 2. and 3. The text of script bundles.
  const OPERATION =
    /__d\("(\w*Clips\w*Query)_instagramRelayOperation",\[\],\(?function\([^)]*\)\{[^}]*?exports="(\d+)"/g;
  // The query's variables are its `LocalArgument`s, declared inline or,
  // in minified bundles, as variables before the definitions list them.
  const argumentsOf = (text, name) => {
    const start = text.indexOf(`__d("${name}.graphql"`);
    if (start < 0) return null;
    const next = text.indexOf('__d("', start + 1);
    const module = text.slice(start, next < 0 ? start + 20000 : Math.min(next, start + 20000));
    const names = [...module.matchAll(/kind:"LocalArgument",name:"(\w+)"/g)].map((m) => m[1]);
    return names.length ? [...new Set(names)] : null;
  };
  const scanned = new Set();
  const found = [];
  const scan = async (urls) => {
    for (const url of urls) {
      if (Date.now() > deadline || scanned.size >= MAX_BUNDLES) return;
      if (scanned.has(url)) continue;
      scanned.add(url);
      let text;
      try {
        const response = await fetch(url, { credentials: 'omit' });
        if (!response.ok) continue;
        text = await response.text();
      } catch {
        continue;
      }
      tried.bundles += 1;
      for (const match of text.matchAll(OPERATION)) {
        const [, name, docId] = match;
        if (found.some((query) => query.name === name)) continue;
        found.push({ name, docId, arguments: argumentsOf(text, name) });
        tried.candidates.push(name);
      }
    }
  };
  const isBundle = (url) => /\.js(\?|$)/.test(url) && /cdninstagram\.com|instagram\.com/.test(url);

  const pageBundles = [
    ...[...document.scripts].map((script) => script.src),
    ...performance.getEntriesByType('resource').map((entry) => entry.name),
  ].filter((url) => url && isBundle(url));
  await scan(pageBundles);
  const fromPage = best(found);
  if (fromPage) return { ...fromPage, found: 'bundles', tried };

  if (Date.now() < deadline) {
    try {
      const html = await (await fetch('/reels/', { credentials: 'include' })).text();
      tried.reelsPage = true;
      const urls = [...html.matchAll(/(?:src|href)="(https:\/\/[^"]+?\.js[^"]*)"/g)]
        .map((match) => match[1].replace(/&amp;/g, '&'))
        .filter(isBundle);
      await scan(urls);
    } catch {
      // Reported through `tried`.
    }
  }
  const fromReels = best(found);
  if (fromReels) return { ...fromReels, found: 'reelsPage', tried };

  return { docId: null, name: null, arguments: null, found: null, tried };
}
