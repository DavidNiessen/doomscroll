## What changes

<!-- One change per pull request. Link the issue it closes: "Closes #123". -->

## Why

## How I checked it

<!-- Tests you added or ran, and what you tried by hand. Screenshots for changes you can see,
     at phone size too. For a provider fix: which feeds, signed in or out. -->

## Checklist

- [ ] `pnpm check` passes (formatting, lint, types, unit tests)
- [ ] `pnpm rust:lint` and `pnpm rust:test` pass, if Rust changed
- [ ] Changed bindings in `apps/app/src/lib/bindings/` are committed, if a Rust type changed
- [ ] New interface text is in `en.ts` and `de.ts`
- [ ] Docs in `apps/web/src/content/docs/` are updated, if behaviour changed
- [ ] Fixtures contain nothing personal (names, IDs, cookies, tokens)
