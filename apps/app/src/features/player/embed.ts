/** Where the YouTube embed page lives; see `@doomscroll/embed-protocol`. */
export const EMBED_URL: string =
  import.meta.env.VITE_EMBED_URL ?? 'https://davidniessen.github.io/doomscroll/embed/';

export const EMBED_ORIGIN: string = new URL(EMBED_URL).origin;
