/**
 * The backend's filter rules (`doomscroll-core/src/filter.rs`), for items
 * already on screen: when a rule is added, matching items leave the feeds
 * at once instead of with the next batch. Keep both in step.
 */
import type { FeedItem } from '@/lib/bindings/FeedItem';
import type { FilterRule } from '@/lib/bindings/FilterRule';

/** Lower-case, without a leading `#` or `@`. */
export function normalizeFilterValue(value: string): string {
  return value
    .trim()
    .replace(/^[#@]+/, '')
    .trim()
    .toLowerCase();
}

/** A letter or digit (of any script) right before or after a match. */
const WORD_BEFORE = /[\p{L}\p{N}]$/u;
const WORD_AFTER = /^[\p{L}\p{N}]/u;

/** Whether `needle` occurs in `haystack` on word boundaries. */
export function containsWord(haystack: string, needle: string): boolean {
  if (!needle) return false;
  let start = haystack.indexOf(needle);
  while (start !== -1) {
    const before = haystack.slice(0, start);
    const after = haystack.slice(start + needle.length);
    if (!WORD_BEFORE.test(before) && !WORD_AFTER.test(after)) return true;
    start = haystack.indexOf(needle, start + 1);
  }
  return false;
}

function searchableText(item: FeedItem): string {
  const tags = item.hashtags.map((tag) => ` #${tag}`).join('');
  const music = item.music ? ` ${item.music.title}` : '';
  return `${item.caption}${tags}${music}`;
}

/** Whether `rule` hides `item`. */
export function matchesRule(
  item: FeedItem,
  rule: Pick<FilterRule, 'kind' | 'value' | 'provider'>,
): boolean {
  const value = normalizeFilterValue(rule.value);
  if (!value) return false;
  switch (rule.kind) {
    case 'creator':
      return (
        (rule.provider === undefined || rule.provider === item.provider) &&
        item.author.handle.toLowerCase() === value
      );
    case 'hashtag':
      return item.hashtags.some((tag) => normalizeFilterValue(tag) === value);
    case 'keyword':
      return containsWord(searchableText(item).toLowerCase(), value);
  }
}
