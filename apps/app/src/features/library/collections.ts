import type { TFunction } from 'i18next';

import type { Collection } from '@/lib/bindings/Collection';
import type { CollectionId } from '@/lib/bindings/CollectionId';

/** The built-in collection every save goes to unless another is chosen. */
export const DEFAULT_COLLECTION: CollectionId = '00000000-0000-0000-0000-000000000000';

/** The built-in collection is named in the UI language; the rest as the user named them. */
export function collectionName(t: TFunction, collection: Pick<Collection, 'id' | 'name'>): string {
  return collection.id === DEFAULT_COLLECTION ? t('library.defaultCollection') : collection.name;
}
