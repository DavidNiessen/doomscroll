import type { Account } from '@/lib/bindings/Account';
import type { NewFeed } from '@/lib/bindings/NewFeed';

export type TemplateId = 'mix' | 'tiktok' | 'shorts' | 'empty';

export interface Template {
  id: TemplateId;
  /** Text the template asks for, and its default. */
  prompt?: { kind: 'hashtag' | 'search'; initial: string };
  /** The feeds, given the prompt's answer. */
  feeds: (answer: string) => NewFeed[];
}

const options = { incognito: false, hideWatched: false };

export const TEMPLATES: readonly Template[] = [
  {
    id: 'mix',
    feeds: () => [
      { provider: 'tiktok', source: { kind: 'forYou' }, options },
      { provider: 'youtube', source: { kind: 'forYou' }, options },
    ],
  },
  {
    id: 'tiktok',
    prompt: { kind: 'hashtag', initial: 'cooking' },
    feeds: (tag) => [
      { provider: 'tiktok', source: { kind: 'forYou' }, options },
      { provider: 'tiktok', source: { kind: 'hashtag', tag }, options },
    ],
  },
  {
    id: 'shorts',
    prompt: { kind: 'search', initial: 'science' },
    feeds: (query) => [
      { provider: 'youtube', source: { kind: 'forYou' }, options },
      { provider: 'youtube', source: { kind: 'search', query }, options },
    ],
  },
  { id: 'empty', feeds: () => [] },
];

/**
 * The template's feeds, signed in where the user signed in during
 * onboarding: their own recommendations from the start.
 */
export function templateFeeds(
  template: Template,
  answer: string,
  accounts: readonly Account[],
): NewFeed[] {
  const typed = answer.trim().replace(/^#/, '');
  // An emptied field falls back to the suggestion shown as placeholder.
  const value = typed === '' ? (template.prompt?.initial ?? '') : typed;
  return template.feeds(value).map((feed) => {
    const account = accounts.find(
      (candidate) => candidate.provider === feed.provider && candidate.status === 'active',
    );
    return account ? { ...feed, accountId: account.id } : feed;
  });
}
