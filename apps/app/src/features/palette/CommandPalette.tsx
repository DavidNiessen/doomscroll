import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Command } from 'cmdk';
import {
  BarChart3,
  Bookmark,
  Focus,
  Headphones,
  History,
  Keyboard,
  LayoutGrid,
  Moon,
  Pause,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Volume2,
} from 'lucide-react';
import { Dialog as Primitive } from 'radix-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { keepOpenForWindowChrome } from '@/components/layout/titleBar';
import { TitleBarSpace } from '@/components/layout/TitleBarSpace';
import { columns } from '@/features/feed/columns';
import { BoardIcon } from '@/features/shell/BoardIcon';
import type { Theme } from '@/lib/bindings/Theme';
import { feedTitle, providerName } from '@/lib/labels';
import { boardsQuery, settingsQuery, useSaveSettings } from '@/lib/queries';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';

const THEMES: readonly Theme[] = ['system', 'dark', 'light', 'oled'];

function Item({
  icon,
  children,
  onSelect,
  keywords,
}: {
  icon: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  keywords?: string[];
}) {
  return (
    <Command.Item
      onSelect={onSelect}
      {...(keywords ? { keywords } : {})}
      className="text-fg data-[selected=true]:bg-surface-hover flex cursor-default items-center gap-3 rounded-md px-3 py-2.5 text-sm [&_svg]:size-4 [&_svg]:shrink-0"
    >
      {icon}
      <span className="truncate">{children}</span>
    </Command.Item>
  );
}

function Group({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <Command.Group
      heading={heading}
      className="[&_[cmdk-group-heading]]:text-fg-subtle px-2 pb-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold"
    >
      {children}
    </Command.Group>
  );
}

/** ⌘K: jump anywhere and run any action by typing. */
export function CommandPalette() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: boards } = useSuspenseQuery(boardsQuery);
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const saveSettings = useSaveSettings();
  const closeDialog = useUi((state) => state.closeDialog);
  const openDialog = useUi((state) => state.openDialog);
  const lastBoardId = useUi((state) => state.lastBoardId);
  const focusedFeedId = usePlayer((state) => state.focusedFeedId);
  const soundLocked = usePlayer((state) => state.audioLockId !== null);
  const spotlight = usePlayer((state) => state.spotlight);
  const currentBoard = boards.find((board) => board.id === lastBoardId);
  const visibleFeeds = new Set(
    [...document.querySelectorAll<HTMLElement>('section[data-feed-id]')].map(
      (element) => element.dataset.feedId,
    ),
  );
  const feedsOnScreen = currentBoard?.feeds.filter((feed) => visibleFeeds.has(feed.id)) ?? [];

  /** Closes the palette, then runs the command. */
  const run = (action: () => void) => () => {
    closeDialog();
    action();
  };

  return (
    <Primitive.Root
      open
      onOpenChange={(open) => {
        if (!open) closeDialog();
      }}
    >
      <Primitive.Portal>
        <Primitive.Overlay className="bg-overlay animate-fade-in fixed inset-0 z-40">
          <TitleBarSpace />
        </Primitive.Overlay>
        <Primitive.Content
          aria-describedby={undefined}
          onPointerDownOutside={keepOpenForWindowChrome}
          onFocusOutside={keepOpenForWindowChrome}
          className="bg-bg-elevated border-border animate-sheet-in fixed top-[12vh] left-1/2 z-50 w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border shadow-2xl"
        >
          <Primitive.Title className="sr-only">{t('nav.commandPalette')}</Primitive.Title>
          <Command loop label={t('nav.commandPalette')}>
            <div className="border-border flex items-center gap-3 border-b px-4">
              <Search className="text-fg-subtle size-4 shrink-0" aria-hidden />
              <Command.Input
                placeholder={t('palette.placeholder')}
                className="placeholder:text-fg-subtle h-12 flex-1 bg-transparent text-sm outline-none"
              />
            </div>
            <Command.List className="max-h-[min(60vh,26rem)] overflow-y-auto pt-2">
              <Command.Empty className="text-fg-muted px-4 py-8 text-center text-sm">
                {t('palette.empty')}
              </Command.Empty>

              {feedsOnScreen.length > 0 && (
                <Group heading={t('palette.groups.feeds')}>
                  {feedsOnScreen.map((feed) => (
                    <Item
                      key={feed.id}
                      icon={<span className="text-fg-subtle text-xs">#</span>}
                      keywords={[providerName(t, feed.provider)]}
                      onSelect={run(() => {
                        usePlayer.getState().focus(feed.id);
                        columns.get(feed.id)?.reveal();
                      })}
                    >
                      {feedTitle(t, feed)} · {providerName(t, feed.provider)}
                    </Item>
                  ))}
                </Group>
              )}

              <Group heading={t('palette.groups.actions')}>
                <Item
                  icon={<Volume2 />}
                  onSelect={run(() => {
                    usePlayer.getState().toggleMuted();
                  })}
                >
                  {t('palette.toggleMute')}
                </Item>
                <Item
                  icon={<Pause />}
                  onSelect={run(() => {
                    usePlayer.getState().togglePaused();
                  })}
                >
                  {t('palette.togglePlay')}
                </Item>
                {(soundLocked || feedsOnScreen.some((feed) => feed.id === focusedFeedId)) && (
                  <Item
                    icon={<Headphones />}
                    onSelect={run(() => {
                      const player = usePlayer.getState();
                      if (player.audioLockId) player.lockAudio(null);
                      else if (player.focusedFeedId) player.listen(player.focusedFeedId);
                    })}
                  >
                    {soundLocked ? t('palette.unlockSound') : t('palette.lockSound')}
                  </Item>
                )}
                {feedsOnScreen.length > 1 && (
                  <Item
                    icon={<Focus />}
                    onSelect={run(() => {
                      usePlayer.getState().toggleSpotlight();
                    })}
                  >
                    {spotlight ? t('palette.spotlightOff') : t('palette.spotlightOn')}
                  </Item>
                )}
                <Item
                  icon={<RefreshCw />}
                  onSelect={run(() => {
                    for (const column of columns.all()) column.refresh();
                  })}
                >
                  {t('palette.refreshAll')}
                </Item>
                {currentBoard && (
                  <Item
                    icon={<Plus />}
                    onSelect={() => {
                      openDialog({ kind: 'addFeed', boardId: currentBoard.id });
                    }}
                  >
                    {t('board.addFeed')}
                  </Item>
                )}
                <Item
                  icon={<LayoutGrid />}
                  onSelect={() => {
                    openDialog({ kind: 'createBoard' });
                  }}
                >
                  {t('nav.newBoard')}
                </Item>
                <Item
                  icon={<Moon />}
                  onSelect={run(() => {
                    const next = THEMES[(THEMES.indexOf(settings.theme) + 1) % THEMES.length];
                    if (next) saveSettings.mutate({ ...settings, theme: next });
                  })}
                >
                  {t('palette.toggleTheme')}
                </Item>
                <Item
                  icon={<Keyboard />}
                  onSelect={() => {
                    openDialog({ kind: 'shortcuts' });
                  }}
                >
                  {t('palette.openShortcuts')}
                </Item>
              </Group>

              <Group heading={t('palette.groups.boards')}>
                {boards.map((board) => (
                  <Item
                    key={board.id}
                    icon={<BoardIcon board={board} className="size-5 text-xs" />}
                    onSelect={run(() => {
                      void navigate({ to: '/boards/$boardId', params: { boardId: board.id } });
                    })}
                  >
                    {board.name}
                  </Item>
                ))}
              </Group>

              <Group heading={t('palette.groups.navigation')}>
                <Item icon={<Bookmark />} onSelect={run(() => void navigate({ to: '/library' }))}>
                  {t('nav.library')}
                </Item>
                <Item icon={<History />} onSelect={run(() => void navigate({ to: '/history' }))}>
                  {t('nav.history')}
                </Item>
                <Item icon={<BarChart3 />} onSelect={run(() => void navigate({ to: '/stats' }))}>
                  {t('nav.stats')}
                </Item>
                <Item icon={<Settings />} onSelect={run(() => void navigate({ to: '/settings' }))}>
                  {t('nav.settings')}
                </Item>
              </Group>
            </Command.List>
          </Command>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
