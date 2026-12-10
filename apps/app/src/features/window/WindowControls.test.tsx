import '@/lib/i18n';

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { WindowChrome } from '@/lib/bindings/WindowChrome';
import { installMockBackend } from '@/mock/install';

import { SYSTEM_CHROME, useWindowChrome } from './chrome';
import { WindowControls } from './WindowControls';

function show(
  chrome: Partial<WindowChrome>,
  state: { maximized?: boolean; fullscreen?: boolean } = {},
) {
  useWindowChrome.setState({
    chrome: { ...SYSTEM_CHROME, available: true, ...chrome },
    maximized: state.maximized ?? false,
    fullscreen: state.fullscreen ?? false,
  });
  return render(<WindowControls />);
}

afterEach(() => {
  useWindowChrome.setState({
    chrome: SYSTEM_CHROME,
    maximized: false,
    fullscreen: false,
    darkSurfaces: 0,
  });
});

describe('WindowControls', () => {
  it('draws Windows caption buttons in the top right corner', () => {
    show({ style: 'windows', end: ['minimize', 'maximize', 'close'] });
    const group = screen.getByRole('group', { name: 'Window controls' });
    expect(group).toHaveClass('right-0');
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Minimize', 'Maximize', 'Close']);
    // Like the system's, they stay out of the tab order.
    for (const button of screen.getAllByRole('button'))
      expect(button).toHaveAttribute('tabindex', '-1');
  });

  it('offers to restore a maximized window', () => {
    show({ style: 'windows', end: ['minimize', 'maximize', 'close'] }, { maximized: true });
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Maximize' })).not.toBeInTheDocument();
  });

  it('draws GTK buttons on both sides, as the layout has them', () => {
    show({ style: 'linux', start: ['close'], end: ['minimize'] });
    const [start, end] = screen.getAllByRole('group');
    expect(start).toHaveClass('left-0');
    expect(start).toHaveTextContent('');
    expect(screen.getByRole('button', { name: 'Close' }).closest('[data-window-chrome]')).toBe(
      start,
    );
    expect(screen.getByRole('button', { name: 'Minimize' }).closest('[data-window-chrome]')).toBe(
      end,
    );
  });

  it('draws nothing for macOS, the system title bar or in full screen', () => {
    show({ style: 'macos' });
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    show({ style: 'system' });
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    show({ style: 'windows', end: ['close'] }, { fullscreen: true });
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('turns light on dark surfaces', () => {
    useWindowChrome.setState({ darkSurfaces: 1 });
    show({ style: 'windows', end: ['close'] });
    expect(screen.getByRole('group')).toHaveAttribute('data-theme', 'dark');
  });

  it('minimizes, maximizes and closes the window', async () => {
    const backend = installMockBackend({ chrome: { style: 'windows' } });
    show({ style: 'windows', end: ['minimize', 'maximize', 'close'] });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Maximize' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    });
    expect(backend.window.maximized).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Minimize' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(backend.window).toMatchObject({ minimized: true, closed: true });
    });
  });
});
