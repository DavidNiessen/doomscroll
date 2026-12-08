import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App';
import { installMockBackend } from '@/mock/install';

beforeEach(() => {
  window.location.hash = '#/stats';
});

describe('StatsPage', () => {
  it('shows each day as a column, and the same numbers as a table', async () => {
    installMockBackend({ seeded: true });
    const user = userEvent.setup();
    render(<App />);

    const daily = await screen.findByRole('listbox', { name: 'Daily screen time' });
    expect(within(daily).getAllByRole('option')).toHaveLength(7);

    const card = daily.closest('figure');
    if (!card) throw new Error('the chart is not in a figure');
    await user.click(within(card).getByRole('button', { name: 'Show as table' }));
    const table = within(card).getByRole('table');
    // A header row, then one row per day.
    expect(within(table).getAllByRole('row')).toHaveLength(8);
  });

  it('switches the range', async () => {
    installMockBackend({ seeded: true });
    const user = userEvent.setup();
    render(<App />);

    await screen.findByRole('listbox', { name: 'Daily screen time' });
    await user.click(screen.getByRole('radio', { name: '30 days' }));
    await waitFor(() => {
      const daily = screen.getByRole('listbox', { name: 'Daily screen time' });
      expect(within(daily).getAllByRole('option')).toHaveLength(30);
    });
    expect(window.location.hash).toContain('range=30');
  });

  it('reads out columns with the arrow keys', async () => {
    installMockBackend({ seeded: true });
    const user = userEvent.setup();
    render(<App />);

    const hours = await screen.findByRole('listbox', { name: 'When you scroll' });
    hours.focus();
    // Focus starts on the newest column; Home goes to the first.
    await user.keyboard('{Home}');
    const first = within(hours).getAllByRole('option')[0];
    expect(first).toHaveAttribute('aria-selected', 'true');
    expect(hours).toHaveAttribute('aria-activedescendant', first?.id);
    await user.keyboard('{ArrowRight}');
    expect(within(hours).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
  });
});
