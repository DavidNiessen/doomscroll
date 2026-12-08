import '@/lib/i18n';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { DemoBanner, DemoNotice } from './DemoNotice';

beforeEach(() => {
  sessionStorage.clear();
});

describe('DemoNotice', () => {
  it('says this is a demo and links to the download', () => {
    render(<DemoNotice />);
    const notice = screen.getByRole('complementary', { name: 'About this demo' });
    expect(notice).toHaveTextContent('You are trying Doomscroll with sample videos.');
    expect(screen.getByRole('link', { name: 'Get the app' })).toHaveAttribute(
      'href',
      '/../#download',
    );
  });

  it('stays closed for the rest of the visit once closed', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<DemoNotice />);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();

    unmount();
    render(<DemoNotice />);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('is not part of the app itself', () => {
    const { container } = render(<DemoBanner />);
    expect(container).toBeEmptyDOMElement();
  });
});
