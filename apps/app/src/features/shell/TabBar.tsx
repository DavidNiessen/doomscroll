import { Link } from '@tanstack/react-router';
import { BarChart3, Bookmark, Layers, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useUi } from '@/stores/ui';

function Tab({ children, label }: { children: ReactNode; label: string }) {
  return (
    <span className="flex flex-col items-center gap-0.5 text-[0.7rem] font-medium [&_svg]:size-[22px]">
      {children}
      {label}
    </span>
  );
}

const tabClass =
  'text-fg-muted data-[status=active]:text-fg flex flex-1 items-center justify-center py-2';

/** Phone navigation along the bottom edge. */
export function TabBar() {
  const { t } = useTranslation();
  const lastBoardId = useUi((state) => state.lastBoardId);
  return (
    <nav
      aria-label={t('nav.boards')}
      className="border-border bg-bg flex shrink-0 border-t pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {lastBoardId ? (
        <Link
          to="/boards/$boardId"
          params={{ boardId: lastBoardId }}
          activeOptions={{ includeSearch: false }}
          className={tabClass}
        >
          <Tab label={t('nav.feeds')}>
            <Layers />
          </Tab>
        </Link>
      ) : (
        <Link to="/" className={tabClass}>
          <Tab label={t('nav.feeds')}>
            <Layers />
          </Tab>
        </Link>
      )}
      <Link to="/library" className={tabClass}>
        <Tab label={t('nav.library')}>
          <Bookmark />
        </Tab>
      </Link>
      <Link to="/stats" className={tabClass}>
        <Tab label={t('nav.stats')}>
          <BarChart3 />
        </Tab>
      </Link>
      <Link to="/settings" className={tabClass}>
        <Tab label={t('nav.settings')}>
          <Settings />
        </Tab>
      </Link>
    </nav>
  );
}
