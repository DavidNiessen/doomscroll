import { getCurrentWindow } from '@tauri-apps/api/window';

import { api } from '@/lib/api';
import type { TitleBarAction } from '@/lib/bindings/TitleBarAction';

import { drawsTitleBar, useWindowChrome } from './chrome';

const INTERACTIVE_TAGS = new Set([
  'A',
  'BUTTON',
  'INPUT',
  'SELECT',
  'TEXTAREA',
  'LABEL',
  'SUMMARY',
]);
const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'menuitem',
  'tab',
  'checkbox',
  'radio',
  'switch',
  'option',
  'slider',
  'combobox',
  'textbox',
]);

function isInteractive(element: Element): boolean {
  if (INTERACTIVE_TAGS.has(element.tagName)) return true;
  const role = element.getAttribute('role');
  if (role !== null && INTERACTIVE_ROLES.has(role)) return true;
  const tabIndex = element.getAttribute('tabindex');
  if (tabIndex !== null && tabIndex !== '-1') return true;
  const editable = element.getAttribute('contenteditable');
  return editable !== null && editable !== 'false';
}

/**
 * Whether a press on `target` belongs to the title bar: it is inside a
 * {@link DRAG_REGION} with nothing interactive in between.
 */
export function isDragTarget(target: EventTarget | null): boolean {
  let element = target instanceof Element ? target : null;
  while (element) {
    if (isInteractive(element)) return false;
    if (element.hasAttribute('data-window-drag')) return true;
    element = element.parentElement;
  }
  return false;
}

function run(action: TitleBarAction): void {
  const current = getCurrentWindow();
  switch (action) {
    case 'toggleMaximize':
      void current.toggleMaximize();
      break;
    case 'minimize':
      void current.minimize();
      break;
    case 'none':
      break;
  }
}

/**
 * Gives the drag regions the behaviour of a title bar, as the system has
 * it: a press moves the window and a double click does what the system
 * is set to do. On Windows a right click opens the window menu.
 *
 * Tauri's own `data-tauri-drag-region` always maximizes on a double click,
 * whatever the system is set to, so the app handles its regions itself.
 * Returns a function that stops it.
 */
export function installDragRegions(doc: Document = document): () => void {
  // macOS acts on a double click when the button comes up, and only if the
  // mouse stayed put; Windows and GTK act when it goes down.
  let pressedAt: { x: number; y: number } | null = null;

  const onMouseDown = (event: MouseEvent) => {
    const state = useWindowChrome.getState();
    if (event.button !== 0 || !drawsTitleBar(state) || !isDragTarget(event.target)) return;
    // No text selection or focus change from pressing on the title bar.
    event.preventDefault();
    if (event.detail === 2) {
      if (state.chrome.style === 'macos') pressedAt = { x: event.clientX, y: event.clientY };
      else run(state.chrome.doubleClick);
    } else if (event.detail === 1) {
      void getCurrentWindow().startDragging();
    }
  };

  const onMouseUp = (event: MouseEvent) => {
    const start = pressedAt;
    pressedAt = null;
    const state = useWindowChrome.getState();
    if (
      start === null ||
      event.button !== 0 ||
      event.detail !== 2 ||
      state.chrome.style !== 'macos' ||
      event.clientX !== start.x ||
      event.clientY !== start.y ||
      !isDragTarget(event.target)
    ) {
      return;
    }
    run(state.chrome.doubleClick);
  };

  const onContextMenu = (event: MouseEvent) => {
    const state = useWindowChrome.getState();
    if (state.chrome.style !== 'windows' || !drawsTitleBar(state)) return;
    if (!isDragTarget(event.target)) return;
    event.preventDefault();
    void api.window.systemMenu(event.clientX, event.clientY);
  };

  doc.addEventListener('mousedown', onMouseDown);
  doc.addEventListener('mouseup', onMouseUp);
  doc.addEventListener('contextmenu', onContextMenu);
  return () => {
    doc.removeEventListener('mousedown', onMouseDown);
    doc.removeEventListener('mouseup', onMouseUp);
    doc.removeEventListener('contextmenu', onContextMenu);
  };
}
