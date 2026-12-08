import { Copy, FolderPlus, MoreVertical, Play, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/components/ui/cn';
import { IconButton } from '@/components/ui/IconButton';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from '@/components/ui/Menu';
import { ProviderBadge } from '@/components/ui/ProviderBadge';
import { useItemActions } from '@/features/feed/actions';
import type { Collection } from '@/lib/bindings/Collection';
import type { FeedItem } from '@/lib/bindings/FeedItem';
import { clock } from '@/lib/format';
import { providerName } from '@/lib/labels';

import { collectionName } from './collections';

/** A poster with a play affordance; shared by library cards and history rows. */
export function ItemThumbnail({
  item,
  className,
  showDuration = true,
}: {
  item: FeedItem;
  className?: string;
  showDuration?: boolean;
}) {
  return (
    <span className={cn('relative block overflow-hidden bg-black', className)}>
      {item.thumbnail && (
        <img
          src={item.thumbnail.url}
          alt=""
          loading="lazy"
          draggable={false}
          className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      )}
      <span className="absolute inset-0 grid place-items-center bg-black/0 opacity-0 transition group-hover:bg-black/20 group-hover:opacity-100 group-has-focus-visible:opacity-100">
        <span className="grid size-11 place-items-center rounded-full bg-black/50 text-white backdrop-blur">
          <Play className="size-5 fill-white" aria-hidden />
        </span>
      </span>
      {showDuration && item.durationMs !== undefined && (
        <span className="absolute right-1.5 bottom-1.5 rounded bg-black/65 px-1 text-[11px] font-medium text-white tabular-nums">
          {clock(item.durationMs / 1000)}
        </span>
      )}
    </span>
  );
}

export interface LibraryCardProps {
  item: FeedItem;
  collections: readonly Collection[];
  /** The collections holding the item. */
  memberOf: readonly string[];
  onPlay: () => void;
  onToggleCollection: (collectionId: string, member: boolean) => void;
  onNewCollection: () => void;
  onRemove: () => void;
}

/** One saved item in the library grid. */
export function LibraryCard({
  item,
  collections,
  memberOf,
  onPlay,
  onToggleCollection,
  onNewCollection,
  onRemove,
}: LibraryCardProps) {
  const { t } = useTranslation();
  const actions = useItemActions();
  const author = item.author.displayName || item.author.handle;
  return (
    // The button names the video by its visible author; its ::after
    // stretches over the card, so the whole card plays it.
    <article className="group group/card relative">
      <ItemThumbnail item={item} className="aspect-[9/16] rounded-lg" />
      <div className="mt-2 min-w-0 px-0.5">
        <div className="flex items-center gap-1.5">
          <ProviderBadge provider={item.provider} compact />
          <button
            type="button"
            onClick={onPlay}
            aria-label={t('library.play', { author })}
            className="after:ring-accent min-w-0 truncate text-start text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2"
          >
            {author}
          </button>
        </div>
        {item.caption && (
          <p className="text-fg-muted mt-0.5 line-clamp-2 text-xs leading-snug break-words">
            {item.caption}
          </p>
        )}
      </div>
      <Menu>
        <MenuTrigger asChild>
          <IconButton
            label={t('common.more')}
            tooltip={false}
            variant="overlay"
            size="sm"
            className="absolute top-1.5 right-1.5 z-10 opacity-100 transition-opacity data-[state=open]:opacity-100 md:opacity-0 md:group-focus-within/card:opacity-100 md:group-hover/card:opacity-100"
          >
            <MoreVertical />
          </IconButton>
        </MenuTrigger>
        <MenuContent>
          <MenuLabel>{t('library.collections')}</MenuLabel>
          {collections.map((collection) => (
            <MenuCheckboxItem
              key={collection.id}
              checked={memberOf.includes(collection.id)}
              onCheckedChange={(checked) => {
                onToggleCollection(collection.id, checked);
              }}
            >
              {collectionName(t, collection)}
            </MenuCheckboxItem>
          ))}
          <MenuItem icon={<FolderPlus />} onSelect={onNewCollection}>
            {t('library.newCollection')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<SquareArrowOutUpRight />}
            onSelect={() => {
              actions.openOriginal(item);
            }}
          >
            {t('item.openOriginal', { provider: providerName(t, item.provider) })}
          </MenuItem>
          <MenuItem
            icon={<Copy />}
            onSelect={() => {
              void actions.copyLink(item);
            }}
          >
            {t('item.copyLink')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onSelect={onRemove}>
            {t('item.unsave')}
          </MenuItem>
        </MenuContent>
      </Menu>
    </article>
  );
}
