import type { FilterRuleKind } from '@/lib/bindings/FilterRuleKind';

export interface ParsedFilter {
  kind: FilterRuleKind;
  value: string;
}

/**
 * Reads what the user typed into the filter box: `#tag` hides a hashtag,
 * `@name` a creator, anything else is a word or phrase.
 */
export function parseFilter(input: string): ParsedFilter | null {
  const text = input.trim().replace(/\s+/g, ' ');
  if (text.startsWith('#')) {
    const value = text.slice(1).trim().replace(/\s+/g, '').toLowerCase();
    return value ? { kind: 'hashtag', value } : null;
  }
  if (text.startsWith('@')) {
    const value = text.slice(1).trim().replace(/\s+/g, '');
    return value ? { kind: 'creator', value } : null;
  }
  return text ? { kind: 'keyword', value: text } : null;
}

/** How a rule reads in the list: with its `#` or `@`. */
export function filterLabel({ kind, value }: ParsedFilter): string {
  if (kind === 'hashtag') return `#${value}`;
  if (kind === 'creator') return `@${value}`;
  return value;
}
