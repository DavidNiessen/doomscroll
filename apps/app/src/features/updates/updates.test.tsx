import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { installMockBackend } from '@/mock/install';
import { useToasts } from '@/stores/toasts';

import { downloadedFraction, useUpdates } from './store';
import { FIRST_CHECK_DELAY_MS } from './useUpdateChecks';

beforeEach(() => {
  useUpdates.setState({ state: { status: 'idle' }, announced: null });
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the update store', () => {
  it('finds, downloads and installs an update, then restarts', async () => {
    const backend = installMockBackend({ update: '0.2.0' });
    const updates = useUpdates.getState();

    await expect(updates.check()).resolves.toMatchObject({ version: '0.2.0' });
    expect(useUpdates.getState().state).toMatchObject({ status: 'available' });

    await updates.install();
    expect(useUpdates.getState().state).toMatchObject({
      status: 'ready',
      update: { version: '0.2.0' },
    });

    await updates.restart();
    expect(backend.restarts).toBe(1);
  });

  it('says when the app is up to date', async () => {
    installMockBackend({ update: null });
    await expect(useUpdates.getState().check()).resolves.toBeNull();
    expect(useUpdates.getState().state.status).toBe('upToDate');
  });

  it('reports a failed check, unless the check was an automatic one', async () => {
    const backend = installMockBackend({ update: '0.2.0' });
    backend.failUpdates = true;

    await useUpdates.getState().check({ quiet: true });
    expect(useUpdates.getState().state.status).toBe('idle');

    await useUpdates.getState().check();
    expect(useUpdates.getState().state).toEqual({ status: 'failed', during: 'check' });
  });

  it('reports a failed install', async () => {
    const backend = installMockBackend({ update: '0.2.0' });
    await useUpdates.getState().check();
    backend.failUpdates = true;
    await useUpdates.getState().install();
    expect(useUpdates.getState().state).toEqual({ status: 'failed', during: 'install' });
  });

  it('never checks again while an update is installed and waiting', async () => {
    const backend = installMockBackend({ update: '0.2.0' });
    await useUpdates.getState().check();
    await useUpdates.getState().install();
    const calls = backend.calls.length;
    await useUpdates.getState().check();
    expect(backend.calls.length).toBe(calls);
    expect(useUpdates.getState().state.status).toBe('ready');
  });
});

describe('downloadedFraction', () => {
  it('is known only with a size', () => {
    expect(downloadedFraction(null)).toBeNull();
    expect(downloadedFraction({ downloaded: 10 })).toBeNull();
    expect(downloadedFraction({ downloaded: 5, total: 20 })).toBe(0.25);
  });
});

describe('the About page', () => {
  beforeEach(() => {
    window.location.hash = '#/settings?section=about';
  });

  it('walks through an update', async () => {
    const backend = installMockBackend({ seeded: true, update: '0.2.0' });
    backend.settings.updates.checkAutomatically = false;
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Check for updates' }));
    expect(await screen.findByText('Version 0.2.0 is available.')).toBeInTheDocument();
    expect(screen.getByText('What’s new')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Download and install' }));
    expect(await screen.findByText('Version 0.2.0 is installed.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Restart now' }));
    await waitFor(() => {
      expect(backend.restarts).toBe(1);
    });
  });

  it('shows the release notes as formatted text with links to the project', async () => {
    const backend = installMockBackend({ seeded: true, update: '0.2.0' });
    backend.settings.updates.checkAutomatically = false;
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Check for updates' }));
    await user.click(await screen.findByText('What’s new'));

    expect(await screen.findByText('What’s Changed')).toBeInTheDocument();
    expect(screen.queryByText(/##|\*\*/)).not.toBeInTheDocument();
    expect(screen.getByText('twice as fast').tagName).toBe('STRONG');
    // The notes do not add headings to the page's outline.
    expect(screen.queryByRole('heading', { name: 'What’s Changed' })).not.toBeInTheDocument();

    const pull = 'https://github.com/DavidNiessen/doomscroll/pull/41';
    await user.click(screen.getByRole('link', { name: pull }));
    expect(open).toHaveBeenCalledWith(pull, '_blank', 'noopener');
    open.mockRestore();
  });

  it('opens no link from the notes that leads outside the project', async () => {
    const backend = installMockBackend({ seeded: true, update: '0.2.0' });
    backend.settings.updates.checkAutomatically = false;
    backend.updateNotes =
      '[Safe](https://github.com/DavidNiessen/doomscroll) and [elsewhere](https://example.com/) <b>raw</b>';
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Check for updates' }));
    await user.click(await screen.findByText('What’s new'));

    expect(await screen.findByRole('link', { name: 'Safe' })).toBeInTheDocument();
    expect(screen.getByText('elsewhere')).not.toHaveAttribute('href');
    expect(screen.queryByRole('link', { name: 'elsewhere' })).not.toBeInTheDocument();
    expect(document.querySelector('details b')).toBeNull();
  });

  it('shows how far the download is, once its size is known', async () => {
    installMockBackend({ seeded: true, update: null });
    render(<App />);
    await screen.findByRole('button', { name: 'Check for updates' });
    const update = { version: '0.2.0', currentVersion: '0.1.0' };

    act(() => {
      useUpdates.setState({ state: { status: 'downloading', update, progress: null } });
    });
    // Before the first chunk the bar moves, without a value.
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');

    act(() => {
      useUpdates.setState({
        state: { status: 'downloading', update, progress: { downloaded: 5, total: 20 } },
      });
    });
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  });

  it('lets automatic checks be turned off', async () => {
    const backend = installMockBackend({ seeded: true, update: null });
    const user = userEvent.setup();
    render(<App />);

    await user.click(
      await screen.findByRole('switch', { name: 'Check for updates automatically' }),
    );
    await waitFor(() => {
      expect(backend.settings.updates.checkAutomatically).toBe(false);
    });
  });

  it('has no update controls in a build without updates', async () => {
    installMockBackend({ seeded: true });
    render(<App />);
    await screen.findByRole('button', { name: /Source code/ });
    expect(screen.queryByRole('heading', { name: 'Updates' })).not.toBeInTheDocument();
  });
});

describe('automatic checks', () => {
  beforeEach(() => {
    window.location.hash = '#/library';
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  it('announce a new version once, soon after start', async () => {
    installMockBackend({ seeded: true, update: '0.2.0' });
    render(<App />);
    await screen.findByRole('heading', { name: 'Library' });

    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
    expect(await screen.findByText('Doomscroll 0.2.0 is available.')).toBeInTheDocument();
    expect(useUpdates.getState().announced).toBe('0.2.0');
  });

  it('stay off when the user turned them off', async () => {
    const backend = installMockBackend({ seeded: true, update: '0.2.0' });
    backend.settings.updates.checkAutomatically = false;
    render(<App />);
    await screen.findByRole('heading', { name: 'Library' });

    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS * 2);
    expect(backend.calls.some((call) => call.command === 'update_check')).toBe(false);
  });
});
