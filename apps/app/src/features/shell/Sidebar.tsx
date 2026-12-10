import { useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  BarChart3,
  Bookmark,
  Command,
  History,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Settings,
  Trash2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { DRAG_REGION } from '@/components/layout/titleBar';
import { cn } from '@/components/ui/cn';
import { IconButton } from '@/components/ui/IconButton';
import { Logo } from '@/components/ui/Logo';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/Menu';
import { Tooltip } from '@/components/ui/Tooltip';
import { useShortcutHints } from '@/features/shortcuts/useKeymap';
import { SessionTimer } from '@/features/wellbeing/SessionTimer';
import { useChromeInsets } from '@/features/window/chrome';
import { boardsQuery } from '@/lib/queries';
import { useUi } from '@/stores/ui';

import { BoardIcon } from './BoardIcon';

function NavLink({
  to,
  icon,
  label,
  collapsed,
}: {
  to: '/library' | '/history' | '/stats' | '/settings';
  icon: ReactNode;
  label: string;
  collapsed: boolean;
}) {
  const link = (
    <Link
      to={to}
      className="text-fg-muted hover:bg-surface-hover hover:text-fg data-[status=active]:bg-surface data-[status=active]:text-fg flex h-9 items-center gap-3 rounded-md px-2.5 text-sm font-medium [&_svg]:size-[18px]"
      aria-label={collapsed ? label : undefined}
    >
      {icon}
      {!collapsed && <span className="truncate">{label}</span>}
    </Link>
  );
  return collapsed ? (
    <Tooltip content={label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

/** Desktop and tablet navigation: boards on top, library and settings below. */
export function Sidebar() {
  const { t } = useTranslation();
  const hint = useShortcutHints();
  const { data: boards } = useSuspenseQuery(boardsQuery);
  const collapsed = useUi((state) => state.sidebarCollapsed);
  const toggle = useUi((state) => state.toggleSidebar);
  const openDialog = useUi((state) => state.openDialog);
  // Whether window controls take the top left corner, above the sidebar.
  const controlsHere = useChromeInsets().start > 0;
  const toggleButton = (
    <IconButton
      label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
      size="sm"
      onClick={toggle}
    >
      {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
    </IconButton>
  );

  return (
    <nav
      aria-label={t('nav.boards')}
      className={cn(
        'border-border bg-bg hidden shrink-0 flex-col border-r md:flex',
        // Wide enough for window controls in the top left corner.
        collapsed
          ? 'w-[max(4rem,calc(var(--ds-chrome-start)+0.75rem))] items-center'
          : 'w-[var(--ds-sidebar-width)]',
      )}
    >
      <div
        {...DRAG_REGION}
        className={cn(
          'flex h-14 w-full shrink-0 items-center gap-2 pr-3 pl-[calc(0.75rem+var(--ds-chrome-start))]',
          collapsed && 'justify-center',
        )}
      >
        {!collapsed && (
          <>
            {/* Window controls stand in for the logo in this corner. */}
            {controlsHere ? null : <Logo className="size-7" />}
            <span className="font-display min-w-0 flex-1 truncate text-base font-semibold tracking-tight">
              {t('app.name')}
            </span>
          </>
        )}
        {!(collapsed && controlsHere) && toggleButton}
      </div>
      {collapsed && controlsHere && <div className="flex justify-center pb-1">{toggleButton}</div>}

      <div className="flex min-h-0 w-full flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2">
        {!collapsed && (
          <h2 className="text-fg-subtle px-2.5 pb-1 text-xs font-semibold tracking-wide uppercase">
            {t('nav.boards')}
          </h2>
        )}
        {boards.map((board) => {
          const link = (
            <Link
              to="/boards/$boardId"
              params={{ boardId: board.id }}
              aria-label={collapsed ? board.name : undefined}
              className={cn(
                'text-fg-muted hover:text-fg data-[status=active]:text-fg flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 text-sm font-medium',
                collapsed && 'justify-center',
              )}
            >
              <BoardIcon board={board} />
              {!collapsed && (
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate">{board.name}</span>
                  <span className="text-fg-subtle text-xs font-normal">
                    {t('board.columns', { count: board.feeds.length })}
                  </span>
                </span>
              )}
            </Link>
          );
          return (
            <div
              key={board.id}
              className="group hover:bg-surface-hover has-[[data-status=active]]:bg-surface flex items-center rounded-md"
            >
              {collapsed ? (
                <Tooltip content={board.name} side="right">
                  {link}
                </Tooltip>
              ) : (
                link
              )}
              {!collapsed && (
                <Menu>
                  <MenuTrigger asChild>
                    <IconButton
                      label={t('common.more')}
                      size="sm"
                      tooltip={false}
                      className="mr-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                    >
                      <MoreHorizontal />
                    </IconButton>
                  </MenuTrigger>
                  <MenuContent>
                    <MenuItem
                      icon={<Plus />}
                      onSelect={() => {
                        openDialog({ kind: 'addFeed', boardId: board.id });
                      }}
                    >
                      {t('board.addFeed')}
                    </MenuItem>
                    <MenuItem
                      icon={<Pencil />}
                      onSelect={() => {
                        openDialog({ kind: 'renameBoard', boardId: board.id });
                      }}
                    >
                      {t('board.rename')}
                    </MenuItem>
                    <MenuItem
                      icon={<Trash2 />}
                      danger
                      onSelect={() => {
                        openDialog({ kind: 'deleteBoard', boardId: board.id });
                      }}
                    >
                      {t('board.delete')}
                    </MenuItem>
                  </MenuContent>
                </Menu>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => {
            openDialog({ kind: 'createBoard' });
          }}
          aria-label={collapsed ? t('nav.newBoard') : undefined}
          className={cn(
            'text-fg-muted hover:bg-surface-hover hover:text-fg flex h-10 items-center gap-2.5 rounded-md px-1.5 text-sm font-medium',
            collapsed && 'justify-center',
          )}
        >
          <span className="border-border-strong grid size-7 place-items-center rounded-md border border-dashed">
            <Plus className="size-4" />
          </span>
          {!collapsed && t('nav.newBoard')}
        </button>
      </div>

      <div className="border-border flex w-full flex-col gap-0.5 border-t px-2 py-2">
        <NavLink to="/library" icon={<Bookmark />} label={t('nav.library')} collapsed={collapsed} />
        <NavLink to="/history" icon={<History />} label={t('nav.history')} collapsed={collapsed} />
        <NavLink to="/stats" icon={<BarChart3 />} label={t('nav.stats')} collapsed={collapsed} />
        <NavLink
          to="/settings"
          icon={<Settings />}
          label={t('nav.settings')}
          collapsed={collapsed}
        />
        <div className={cn('mt-1 flex items-center gap-1', collapsed ? 'flex-col' : 'px-1')}>
          <SessionTimer compact={collapsed} />
          <IconButton
            label={t('nav.commandPalette')}
            shortcut={hint('palette')}
            size="sm"
            className={collapsed ? '' : 'ml-auto'}
            onClick={() => {
              openDialog({ kind: 'palette' });
            }}
          >
            <Command />
          </IconButton>
        </div>
      </div>
    </nav>
  );
}
