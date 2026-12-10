import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { DRAG_REGION } from '@/components/layout/titleBar';
import { cn } from '@/components/ui/cn';
import type { WindowButton } from '@/lib/bindings/WindowButton';

import {
  drawsTitleBar,
  LINUX_BUTTON_GAP,
  LINUX_BUTTON_SIZE,
  LINUX_EDGE_GAP,
  readWindowState,
  runWindowButton,
  useWindowChrome,
  WINDOWS_BUTTON_WIDTH,
} from './chrome';

type Glyph = WindowButton | 'restore';

/** Windows 11's caption glyphs, drawn on a 10px grid. */
function WindowsGlyph({ glyph }: { glyph: Glyph }) {
  const paths: Record<Glyph, ReactNode> = {
    minimize: <path d="M0 5.5h10" />,
    maximize: <rect x="0.5" y="0.5" width="9" height="9" rx="1" />,
    restore: (
      <>
        <rect x="0.5" y="2.5" width="7" height="7" rx="1" />
        <path d="M2.5 2.5v-1a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" />
      </>
    ),
    close: <path d="M0.5 0.5l9 9m0-9l-9 9" />,
  };
  return (
    <svg
      aria-hidden
      viewBox="0 0 10 10"
      width="10"
      height="10"
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      vectorEffect="non-scaling-stroke"
    >
      {paths[glyph]}
    </svg>
  );
}

/** The symbolic icons of a GTK header bar, on a 16px grid. */
function LinuxGlyph({ glyph }: { glyph: Glyph }) {
  const paths: Record<Glyph, ReactNode> = {
    minimize: <path d="M4.5 11.5h7" />,
    maximize: <rect x="4.5" y="4.5" width="7" height="7" rx="1" />,
    restore: (
      <>
        <rect x="4.5" y="6.5" width="5" height="5" rx="1" />
        <path d="M6.5 4.5h4a1 1 0 0 1 1 1v4" />
      </>
    ),
    close: <path d="M5 5l6 6m0-6l-6 6" />,
  };
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[glyph]}
    </svg>
  );
}

function useLabel(button: WindowButton, maximized: boolean): string {
  const { t } = useTranslation();
  if (button === 'maximize' && maximized) return t('window.restore');
  return t(`window.${button}`);
}

function ControlButton({
  button,
  style,
  maximized,
  focused,
}: {
  button: WindowButton;
  style: 'windows' | 'linux';
  maximized: boolean;
  focused: boolean;
}) {
  const label = useLabel(button, maximized);
  const glyph: Glyph = button === 'maximize' && maximized ? 'restore' : button;
  return (
    <button
      type="button"
      aria-label={label}
      // Like the system's own, the controls never take keyboard focus:
      // the system's shortcuts do the same from the keyboard.
      tabIndex={-1}
      title={style === 'windows' ? label : undefined}
      data-window-button={button}
      onMouseDown={(event) => {
        // Keep focus, and any text selection, where it is.
        event.preventDefault();
      }}
      onClick={() => {
        void runWindowButton(button).then(readWindowState);
      }}
      className={cn(
        'grid place-items-center transition-colors duration-100',
        style === 'windows' && [
          'h-full',
          focused ? 'text-fg' : 'text-fg-subtle',
          button === 'close'
            ? 'hover:bg-[#c42b1c] hover:text-white active:bg-[#c42b1c]/90 active:text-white/80'
            : 'hover:bg-fg/[0.06] active:bg-fg/[0.04] active:text-fg-muted',
        ],
        style === 'linux' && [
          'rounded-full',
          focused ? 'bg-fg/10 text-fg' : 'bg-fg/[0.05] text-fg-muted',
          'hover:bg-fg/15 active:bg-fg/30',
        ],
      )}
      style={
        style === 'windows'
          ? { width: WINDOWS_BUTTON_WIDTH }
          : { width: LINUX_BUTTON_SIZE, height: LINUX_BUTTON_SIZE }
      }
    >
      {style === 'windows' ? <WindowsGlyph glyph={glyph} /> : <LinuxGlyph glyph={glyph} />}
    </button>
  );
}

/**
 * Minimize, maximize and close, where the app draws the title bar itself
 * on Windows and Linux, in the corners the system puts them. macOS draws
 * its traffic lights itself. They sit above everything, dialogs and the
 * viewer included, as the system's own would.
 */
export function WindowControls() {
  const { t } = useTranslation();
  const state = useWindowChrome();
  if (!drawsTitleBar(state)) return null;
  const { chrome, maximized, focused } = state;
  const style = chrome.style;
  if (style !== 'windows' && style !== 'linux') return null;
  const dark = state.darkSurfaces > 0;

  const group = (side: 'start' | 'end', buttons: readonly WindowButton[]) =>
    buttons.length > 0 && (
      <div
        {...DRAG_REGION}
        role="group"
        aria-label={t('window.controls')}
        data-window-chrome={side}
        data-theme={dark ? 'dark' : undefined}
        className={cn(
          'pointer-events-auto fixed top-0 z-[70] flex h-14 items-center',
          side === 'start' ? 'left-0' : 'right-0',
          dark && 'text-fg',
        )}
        style={
          style === 'linux'
            ? {
                gap: LINUX_BUTTON_GAP,
                [side === 'start' ? 'paddingLeft' : 'paddingRight']: LINUX_EDGE_GAP,
              }
            : undefined
        }
      >
        {buttons.map((button) => (
          <ControlButton
            key={button}
            button={button}
            style={style}
            maximized={maximized}
            focused={focused}
          />
        ))}
      </div>
    );

  return (
    <>
      {group('start', chrome.start)}
      {group('end', chrome.end)}
    </>
  );
}
