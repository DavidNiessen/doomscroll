import { describe, expect, it } from 'vitest';

import type { ProviderError } from '@/lib/bindings/ProviderError';
import { i18n } from '@/lib/i18n';
import { IpcError } from '@/lib/ipc';

import { describeFeedError } from './errors';

const t = i18n.getFixedT('en');

function view(error: ProviderError, canShowPage = true) {
  return describeFeedError(t, new IpcError({ kind: 'provider', error }), 'tiktok', {
    canShowPage,
  });
}

describe('feed errors', () => {
  it('offers to show the check where the page can be shown', () => {
    expect(view({ code: 'challenge', message: 'captcha' })).toEqual({
      message: 'TikTok wants to check you are human. Show the check to solve it.',
      remedy: 'verify',
      freshRetry: true,
    });
  });

  it('asks to try again later where it cannot', () => {
    expect(view({ code: 'challenge', message: 'captcha' }, false)).toEqual({
      message: 'TikTok wants to check you are human. Try again later or sign in.',
      remedy: 'retry',
      freshRetry: true,
    });
  });

  it('does not call a refused request a check', () => {
    const refused = view({ code: 'refused', message: 'an empty reply' });
    expect(refused.message).toBe(
      'TikTok turned the request down. Try again; if it keeps happening, sign in.',
    );
    expect(refused.remedy).toBe('retry');
    // The backend already threw the refused page away.
    expect(refused.freshRetry).toBeUndefined();
  });

  it('has the same messages in German', () => {
    const de = i18n.getFixedT('de');
    const error = new IpcError({ kind: 'provider', error: { code: 'refused', message: 'x' } });
    expect(describeFeedError(de, error, 'tiktok', { canShowPage: true }).message).toContain(
      'TikTok hat die Anfrage abgelehnt',
    );
  });
});
