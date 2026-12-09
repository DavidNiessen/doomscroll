// Runs inside the hidden Instagram page. The provider calls it as
// `(source)(path)`; the page itself is never shown.
//
// Tells which GraphQL queries one of Instagram's pages starts with, the way
// Instagram's own client finds out when a link is clicked:
//
// 1. Its router asks the server what the page at `path` is. The answer names
//    the page's entry point, a module of Instagram's client, and the page's
//    properties (a profile's user id, a search's words), and makes the
//    module loadable. A page that moved (a hashtag's page is a search now)
//    comes with the page it moved to.
// 2. The entry point says which queries the page asks, each with its number
//    and variables (`getPreloadProps`), and which further entry points
//    belong to the page (the tab of a profile, for one).
// 3. The client adds the variables a query takes from the client itself:
//    the flags it was built with.
//
// Nothing is asked here but what the page is; the provider sends the
// queries. The answer is one of
//
//   { signedIn, entryPoint, queries }   the queries, each { key, doc_id,
//                                       name, variables }, in the order the
//                                       entry points name them
//   { signedIn, missing: true }         Instagram has no page at `path`
//   { signedIn, problem }               the page's code is not what this
//                                       script knows; `problem` says where
// eslint-disable-next-line no-unused-vars -- invoked by the provider
async function routeQueries(path) {
  let signedIn = false;
  try {
    const actor = window.require('RelayAPIConfigDefaults')?.actorID;
    signedIn = actor !== undefined && actor !== null && String(actor) !== '0';
  } catch {
    // Not a page with Instagram's modules; said below.
  }

  const read = async () => {
    let router;
    try {
      router = window.require('fetchAnonymousCometRoute');
    } catch {
      // Said below.
    }
    if (typeof router?.fetchAnonymousCometRouteForTransition !== 'function') {
      return { problem: 'the page has no router to ask (fetchAnonymousCometRoute)' };
    }
    const actor = signedIn ? String(window.require('RelayAPIConfigDefaults').actorID) : '0';
    const answer = await router.fetchAnonymousCometRouteForTransition(path, actor, null);
    let route = answer?.result ?? null;
    for (let moved = 0; route?.type === 'routeRedirect' && moved < 3; moved += 1) {
      route = route.redirectResult;
    }
    if (answer?.error === true || route === null) return { missing: true };
    const view = route.routeDefinition?.rootView;
    if (!view?.entryPoint) {
      return { problem: `the route is a ${route.type ?? 'thing'} without an entry point` };
    }

    const queries = [];
    const collect = async (point, params, depth) => {
      let loaded = point;
      if (typeof loaded?.getPreloadProps !== 'function' && typeof loaded?.load === 'function') {
        loaded = await loaded.load();
      }
      if (typeof loaded?.getPreloadProps !== 'function') return false;
      const preload = loaded.getPreloadProps(params) ?? {};
      for (const [key, query] of Object.entries(preload.queries ?? {})) {
        const request = query?.parameters?.params ?? query?.parameters;
        if (typeof request?.id !== 'string' || typeof request?.name !== 'string') continue;
        const provided = {};
        for (const [name, provider] of Object.entries(request.providedVariables ?? {})) {
          try {
            provided[name] = provider.get();
          } catch {
            // Left out, like a flag the client could not read.
          }
        }
        queries.push({
          key,
          doc_id: request.id,
          name: request.name,
          variables: { ...query.variables, ...provided },
        });
      }
      if (depth < 4) {
        for (const nested of Object.values(preload.entryPoints ?? {})) {
          await collect(nested?.entryPoint, nested?.entryPointParams, depth + 1);
        }
      }
      return true;
    };
    // The page's parameters: what the address said, and for the rest what
    // the route says they are when the address says nothing.
    const match = route.routeMatchInfos?.[0] ?? {};
    const routeParams = {};
    for (const [name, declared] of Object.entries(match.routeParams ?? {})) {
      routeParams[name] = declared?.default ?? null;
    }
    Object.assign(routeParams, match.instanceParams ?? {});
    const understood = await collect(
      view.entryPoint,
      {
        routeProps: view.props ?? {},
        routeParams,
        passthroughProps: null,
        timeSpentMetaData: route.timeSpentMetaData ?? null,
      },
      0,
    );
    if (!understood) return { problem: 'the entry point does not say what it preloads' };

    let entryPoint = null;
    try {
      entryPoint = view.entryPoint.getModuleId?.() ?? null;
    } catch {
      // Only for the log.
    }
    return { entryPoint, queries };
  };

  let result;
  try {
    result = await read();
  } catch (error) {
    result = { problem: String(error?.message ?? error).slice(0, 200) };
  }
  // Through JSON, so only plain values go back.
  return JSON.parse(JSON.stringify({ signedIn, ...result }));
}
