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
});
