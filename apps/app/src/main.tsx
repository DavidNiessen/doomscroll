// Must stay the first import: it hardens the window before other code runs.
import './harden';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import './styles/global.css';
import './lib/i18n';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app/App';
import { applyStoredTheme } from './features/theme/theme';
import { startWindowChrome } from './features/window/chrome';
import { installDragRegions } from './features/window/drag';

/**
 * Outside Tauri (`pnpm dev:ui`, end-to-end tests, the website demo) the UI
 * talks to an in-browser mock backend. The import is dynamic so release
 * builds do not ship it.
 */
async function connectBackend(): Promise<void> {
  if ('__TAURI_INTERNALS__' in window) return;
  if (import.meta.env.DEV || import.meta.env.VITE_MOCK_BACKEND === 'true') {
    const { installMockBackend, takeMockOptionsFromUrl } = await import('./mock/install');
    installMockBackend(takeMockOptionsFromUrl());
  }
}

async function start(): Promise<void> {
  applyStoredTheme();
  await connectBackend();
  await startWindowChrome();
  installDragRegions();
  const root = document.getElementById('root');
  if (!root) throw new Error('Root element #root is missing from index.html');
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
