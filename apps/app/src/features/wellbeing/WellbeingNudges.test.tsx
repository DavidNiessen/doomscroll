import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App';
import { installMockBackend } from '@/mock/install';
import { usePlayer } from '@/stores/player';

import { useDismissals } from './dismissals';

const MINUTE = 60_000;

/** A seeded backend whose user scrolled `minutes` today, with a 15 min limit. */
function scrolledToday(minutes: number) {
  const backend = installMockBackend({ seeded: true });
  backend.settings.wellbeing.dailyLimitMinutes = 15;
  const now = Date.now();
  backend.usage.push({ startedAt: now - minutes * MINUTE, endedAt: now });
  return backend;
}

beforeEach(() => {
  localStorage.clear();
  useDismissals.setState({ limitDismissedOn: null, breakDismissed: null });
  usePlayer.setState({ paused: false, suspended: false, suspendedFor: [] });
  window.location.hash = '#/stats';
});

describe('WellbeingNudges', () => {
  it('stays quiet under the daily limit', async () => {
    scrolledToday(5);
    render(<App />);
    await screen.findByText('Screen time today');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('holds videos at the limit and pauses them for a break', async () => {
    scrolledToday(20);
    const user = userEvent.setup();
    render(<App />);

    await screen.findByRole('dialog', { name: 'You reached your daily limit' });
    expect(usePlayer.getState().suspended).toBe(true);
    expect(document.documentElement).toHaveClass('ds-grayscale');

    await user.click(screen.getByRole('button', { name: 'Take a break' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(usePlayer.getState()).toMatchObject({ paused: true, suspended: false });
    // Not again today, even after a restart.
    expect(localStorage.getItem('doomscroll.limitDismissedOn')).toBeTruthy();
  });

  it('lets you keep scrolling without pausing', async () => {
    scrolledToday(20);
    const user = userEvent.setup();
    render(<App />);

    await screen.findByRole('dialog', { name: 'You reached your daily limit' });
    await user.click(screen.getByRole('button', { name: 'Keep scrolling' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(usePlayer.getState()).toMatchObject({ paused: false, suspended: false });
  });
});
