/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `true` builds the UI with the in-browser mock backend (website demo). */
  readonly VITE_MOCK_BACKEND?: string;
  /** `true` marks the website demo build; see `features/demo`. */
  readonly VITE_DEMO?: string;
  /** Origin and path of the YouTube embed page; see `features/player/embed`. */
  readonly VITE_EMBED_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
