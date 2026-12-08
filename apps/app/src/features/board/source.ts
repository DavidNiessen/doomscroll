import type { FeedSource } from '@/lib/bindings/FeedSource';
import type { SourceKind } from '@/lib/bindings/SourceKind';

/** The text a source kind needs, if any. */
export function sourceValue(source: FeedSource): string {
  switch (source.kind) {
    case 'hashtag':
      return source.tag;
    case 'creator':
      return source.handle;
    case 'search':
      return source.query;
    case 'forYou':
    case 'following':
      return '';
  }
}

/** Builds a source from the form, tolerating `#tag` and `@handle` input. */
export function buildSource(kind: SourceKind, raw: string): FeedSource | null {
  const value = raw.trim();
  switch (kind) {
    case 'forYou':
    case 'following':
      return { kind };
    case 'hashtag': {
      const tag = value.replace(/^#+/, '').replace(/\s+/g, '');
      return tag ? { kind, tag } : null;
    }
    case 'creator': {
      const handle = value.replace(/^@+/, '').replace(/\s+/g, '');
      return handle ? { kind, handle } : null;
    }
    case 'search':
      return value ? { kind, query: value } : null;
  }
}
