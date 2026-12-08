import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { installMockBackend } from '@/mock/install';

import { App } from './App';

describe('App', () => {
  it('opens the last board and lists all boards', async () => {
    installMockBackend({ seeded: true });
    render(<App />);
    expect(await screen.findByRole('link', { name: /Morning mix/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Food/ })).toBeInTheDocument();
    expect(window.location.hash).toMatch(/^#\/boards\//);
  });

  it('starts onboarding on the first run', async () => {
    installMockBackend({ seeded: false });
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Welcome to Doomscroll' }),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('#/welcome');
  });

  describe('with search parameters it does not know', () => {
    it('opens the first settings section for one that does not exist', async () => {
      installMockBackend({ seeded: true });
      window.location.hash = '#/settings?section=bogus';
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Appearance' })).toBeInTheDocument();
      expect(screen.queryByText('Something broke')).not.toBeInTheDocument();
    });

    it('shows the default range of the stats for one that does not exist', async () => {
      installMockBackend({ seeded: true });
      window.location.hash = '#/stats?range=bogus';
      render(<App />);
      expect(await screen.findByText('Screen time today')).toBeInTheDocument();
      expect(screen.queryByText('Something broke')).not.toBeInTheDocument();
    });

    it('reads a number as text, so a search for 123 works', async () => {
      installMockBackend({ seeded: true });
      window.location.hash = '#/library?q=123';
      render(<App />);
      expect(await screen.findByRole('searchbox')).toHaveValue('123');
    });
  });
});
