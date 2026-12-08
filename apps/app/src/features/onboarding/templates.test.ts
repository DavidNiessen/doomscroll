import { describe, expect, it } from 'vitest';

import type { Account } from '@/lib/bindings/Account';

import { templateFeeds, TEMPLATES } from './templates';

function template(id: string) {
  const found = TEMPLATES.find((candidate) => candidate.id === id);
  if (!found) throw new Error(id);
  return found;
}

const account = (provider: Account['provider'], status: Account['status']): Account => ({
  id: `${provider}-${status}`,
  provider,
  label: provider,
  status,
  createdAt: 0,
});

describe('templateFeeds', () => {
  it('uses the answer, without a leading #', () => {
    const feeds = templateFeeds(template('tiktok'), '#pasta', []);
    expect(feeds[1]?.source).toEqual({ kind: 'hashtag', tag: 'pasta' });
  });

  it('falls back to the suggestion when the answer is empty', () => {
    const feeds = templateFeeds(template('shorts'), '  ', []);
    expect(feeds[1]?.source).toEqual({ kind: 'search', query: 'science' });
  });

  it('signs feeds in with active accounts of the same provider', () => {
    const feeds = templateFeeds(template('mix'), '', [
      account('tiktok', 'active'),
      account('youtube', 'expired'),
    ]);
    expect(feeds.map((feed) => feed.accountId)).toEqual(['tiktok-active', undefined]);
  });

  it('starts empty boards empty', () => {
    expect(templateFeeds(template('empty'), '', [])).toEqual([]);
  });
});
