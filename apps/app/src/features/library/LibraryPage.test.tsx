import { clearMocks } from '@tauri-apps/api/mocks';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App';
import { installMockBackend } from '@/mock/install';

beforeEach(() => {
  window.location.hash = '#/library';
});

afterEach(() => {
  clearMocks();
  window.location.hash = '';
});

describe('LibraryPage', () => {
  it('lists saved videos by collection and filters by search', async () => {
    installMockBackend({ seeded: true });
    const user = userEvent.setup();
    render(<App />);

    const collections = await screen.findByRole('navigation', { name: 'Collections' });
    expect(await screen.findAllByRole('button', { name: /Play the video by/ })).toHaveLength(14);

    await user.click(within(collections).getByRole('button', { name: /Recipes/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Play the video by/ })).toHaveLength(5);
    });
    expect(window.location.hash).toMatch(/collection=/);

    await user.type(screen.getByRole('searchbox'), 'zzzz-nothing');
    expect(await screen.findByText('No matches')).toBeInTheDocument();
  });

  it('plays a saved video full screen and closes with Escape', async () => {
    installMockBackend({ seeded: true });
    const user = userEvent.setup();
    render(<App />);

    const cards = await screen.findAllByRole('button', { name: /Play the video by/ });
    await user.click(cards[2]!);
    const viewer = await screen.findByRole('dialog', { name: 'Library' });
    expect(within(viewer).getByText('3 of 14')).toBeInTheDocument();

    await user.keyboard('j');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
