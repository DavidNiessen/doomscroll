/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `true` builds the UI with the in-browser mock backend (website demo). */
  readonly VITE_MOCK_BACKEND?: string;
  /** `true` marks the website demo build; see `features/demo`. */
  readonly VITE_DEMO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
