import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App';
import { installMockBackend } from '@/mock/install';
import { useUi } from '@/stores/ui';

beforeEach(() => {
  window.location.hash = '#/settings?section=shortcuts';
  // The store outlives each test; a dialog left open would cover the page.
  useUi.setState({ dialog: null });
});

async function setup() {
  const backend = installMockBackend({ seeded: true });
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole('heading', { name: 'Keyboard', level: 2 });
  /** The keys the backend saved for an action. */
  const saved = async (action: string) => {
    const settings = (await backend.handle('settings_get', {})) as {
      shortcuts: { bindings: Record<string, unknown> };
    };
    return settings.shortcuts.bindings[action];
  };
  return { user, saved };
}

describe('ShortcutsSection', () => {
  it('records a key for an action and saves it', async () => {
    const { user, saved } = await setup();
    await user.click(screen.getByRole('button', { name: 'Add key for “Copy the link”' }));
    expect(
      screen.getByText('Press the key for “Copy the link”, or Esc to cancel.'),
    ).toBeInTheDocument();

    await user.keyboard('q');
    expect(
      await screen.findByRole('button', { name: 'Remove Q from “Copy the link”' }),
    ).toBeInTheDocument();
    expect(await saved('copyLink')).toEqual([
      { key: 'c', shift: false, mod: false },
      { key: 'q', shift: false, mod: false },
    ]);
  });

  it('moves a key from the action that had it, once asked', async () => {
    const { user, saved } = await setup();
    await user.click(screen.getByRole('button', { name: 'Add key for “Copy the link”' }));
    await user.keyboard('w');
    expect(await screen.findByText('W already does “Previous video”.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove W from “Previous video”' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Use it here' }));
    expect(
      await screen.findByRole('button', { name: 'Remove W from “Copy the link”' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Remove W from “Previous video”' }),
    ).not.toBeInTheDocument();
    expect(await saved('previous')).toEqual([{ key: 'ArrowUp', shift: false, mod: false }]);
  });

  it('refuses the feed numbers and cancels with Escape', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Add key for “Refresh the feed”' }));
    await user.keyboard('3');
    expect(
      await screen.findByText('The digits 1–9 pick a feed. Hold Ctrl to use one.'),
    ).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Add key for “Refresh the feed”' })).toBeVisible();
    expect(screen.queryByText(/The digits 1–9 pick a feed/)).not.toBeInTheDocument();
  });

  it('removes keys and gives the defaults back', async () => {
    const { user, saved } = await setup();
    await user.click(screen.getByRole('button', { name: 'Remove B from “Save to library”' }));
    const row = (await screen.findByText('Save to library')).parentElement;
    expect(row && within(row).getByText('No key')).toBeInTheDocument();
    expect(await saved('save')).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Default keys for “Save to library”' }));
    expect(
      await screen.findByRole('button', { name: 'Remove B from “Save to library”' }),
    ).toBeInTheDocument();
    expect(await saved('save')).toBeUndefined();
  });

  it('uses a new key at once, and not while recording one', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Add key for “Show the shortcuts”' }));
    // Recording takes the key: no shortcut runs.
    await user.keyboard('q');
    await screen.findByRole('button', { name: 'Remove Q from “Show the shortcuts”' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(document.body);
    await user.keyboard('q');
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(help).getByText('Q')).toBeInTheDocument();
  });

  it('resets every shortcut after asking', async () => {
    const { user, saved } = await setup();
    const resetAll = screen.getByRole('button', { name: 'Reset all shortcuts' });
    expect(resetAll).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Remove O from “Open on the provider”' }));
    await waitFor(() => {
      expect(resetAll).toBeEnabled();
    });

    await user.click(resetAll);
    const confirm = await screen.findByRole('dialog', { name: 'Reset all shortcuts' });
    await user.click(within(confirm).getByRole('button', { name: 'Reset all shortcuts' }));
    expect(
      await screen.findByRole('button', { name: 'Remove O from “Open on the provider”' }),
    ).toBeInTheDocument();
    expect(await saved('open')).toBeUndefined();
  });
});
