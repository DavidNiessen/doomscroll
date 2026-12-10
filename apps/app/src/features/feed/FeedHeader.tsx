import {
  ArrowLeft,
  ArrowRight,
  Focus,
  Headphones,
  Lock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
  UserRound,
  Volume2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/components/ui/cn';
import { IconButton } from '@/components/ui/IconButton';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from '@/components/ui/Menu';
import { ProviderBadge } from '@/components/ui/ProviderBadge';
import { useShortcutHints } from '@/features/shortcuts/useKeymap';
import type { Feed } from '@/lib/bindings/Feed';
import { feedTitle } from '@/lib/labels';
import { useAccounts } from '@/lib/queries';

export interface FeedHeaderProps {
  feed: Feed;
  /** 1-based position, for the "focus feed N" shortcut. */
  position: number;
  focused: boolean;
  /** Plays the sound (unless everything is muted). */
  hasSound: boolean;
  /** The sound is locked to this feed. */
  soundLocked: boolean;
  /** The other feeds pause while this one is focused or has the sound. */
  spotlight: boolean;
  solo: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onEdit: () => void;
  onToggleSolo: () => void;
  onToggleSoundLock: () => void;
  onToggleSpotlight: () => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}

export function FeedHeader({
  feed,
  position,
  focused,
  hasSound,
  soundLocked,
  spotlight,
  solo,
  canMoveLeft,
  canMoveRight,
  refreshing,
  onRefresh,
  onEdit,
  onToggleSolo,
  onToggleSoundLock,
  onToggleSpotlight,
  onMove,
  onRemove,
}: FeedHeaderProps) {
  const hint = useShortcutHints();
  const { t } = useTranslation();
  const { data: accounts } = useAccounts();
  const account = accounts?.find((candidate) => candidate.id === feed.accountId);
  const title = feedTitle(t, feed);

  return (
    <header
      className={cn(
        // A size container: narrow columns drop the focus button (it is in the menu).
        'border-border @container flex h-11 shrink-0 items-center gap-2 border-b pr-1 pl-3',
        focused && 'shadow-[inset_0_-2px_0_var(--ds-accent)]',
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col leading-tight">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-sm font-semibold" title={title}>
            {title}
          </h2>
          {hasSound && (
            <span
              className="text-accent flex shrink-0 items-center gap-0.5"
              title={soundLocked ? t('feed.soundLocked') : t('feed.hasSound')}
            >
              <Volume2 className="size-3.5" aria-hidden />
              {soundLocked && <Lock className="size-3" aria-hidden />}
              <span className="sr-only">
                {soundLocked ? t('feed.soundLocked') : t('feed.hasSound')}
              </span>
            </span>
          )}
        </div>
        <div className="text-fg-muted flex min-w-0 items-center gap-1.5 text-xs">
          <ProviderBadge provider={feed.provider} className="font-normal" />
          <span aria-hidden>·</span>
          <span className="flex min-w-0 items-center gap-1">
            <UserRound className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{account ? account.label : t('feed.signedOut')}</span>
          </span>
          {feed.options.incognito && (
            <>
              <span aria-hidden>·</span>
              <span>{t('feed.incognito')}</span>
            </>
          )}
        </div>
      </div>
      <IconButton
        label={t('feed.refresh')}
        shortcut={hint('refresh')}
        size="sm"
        onClick={onRefresh}
        disabled={refreshing}
      >
        <RefreshCw className={cn(refreshing && 'animate-spin')} />
      </IconButton>
      <IconButton
        label={t('feed.lockSound')}
        shortcut={hint('lockSound')}
        size="sm"
        aria-pressed={soundLocked}
        active={soundLocked}
        className="hidden @min-[22rem]:inline-flex"
        onClick={onToggleSoundLock}
      >
        <Headphones />
      </IconButton>
      <IconButton
        label={solo ? t('feed.leaveFocus') : t('feed.focus')}
        shortcut={hint('expand')}
        size="sm"
        className="hidden md:@min-[20rem]:inline-flex"
        onClick={onToggleSolo}
      >
        {solo ? <Minimize2 /> : <Maximize2 />}
      </IconButton>
      <Menu>
        <MenuTrigger asChild>
          <IconButton label={t('common.more')} size="sm" tooltip={false}>
            <MoreHorizontal />
          </IconButton>
        </MenuTrigger>
        <MenuContent>
          <MenuItem
            icon={solo ? <Minimize2 /> : <Maximize2 />}
            onSelect={onToggleSolo}
            className="hidden md:flex"
          >
            {solo ? t('feed.leaveFocus') : t('feed.focus')}
          </MenuItem>
          <MenuCheckboxItem checked={soundLocked} onCheckedChange={onToggleSoundLock}>
            <span className="flex items-center gap-2.5">
              <Headphones className="size-4" aria-hidden />
              {t('feed.lockSound')}
            </span>
          </MenuCheckboxItem>
          <MenuCheckboxItem checked={spotlight} onCheckedChange={onToggleSpotlight}>
            <span className="flex items-center gap-2.5">
              <Focus className="size-4" aria-hidden />
              {t('feed.spotlight')}
            </span>
          </MenuCheckboxItem>
          <MenuSeparator />
          <MenuItem icon={<Pencil />} onSelect={onEdit}>
            {t('feed.edit')}
          </MenuItem>
          <MenuItem
            icon={<ArrowLeft />}
            disabled={!canMoveLeft}
            onSelect={() => {
              onMove(-1);
            }}
          >
            {t('feed.moveLeft')}
          </MenuItem>
          <MenuItem
            icon={<ArrowRight />}
            disabled={!canMoveRight}
            onSelect={() => {
              onMove(1);
            }}
          >
            {t('feed.moveRight')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onSelect={onRemove}>
            {t('feed.remove')}
          </MenuItem>
        </MenuContent>
      </Menu>
      <span className="sr-only">{position}</span>
    </header>
  );
}
