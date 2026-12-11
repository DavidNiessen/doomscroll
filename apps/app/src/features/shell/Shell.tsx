import { Outlet } from '@tanstack/react-router';

import { DemoBanner } from '@/features/demo/DemoNotice';
import { useShortcuts } from '@/features/shortcuts/useShortcuts';
import { WellbeingNudges } from '@/features/wellbeing/WellbeingNudges';

import { Dialogs } from './Dialogs';
import { Sidebar } from './Sidebar';
import { TabBar } from './TabBar';

/** The app frame: navigation around the current page. */
export function Shell() {
  useShortcuts();
  return (
    <div className="flex h-dvh flex-col">
      <DemoBanner />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar />
        {/* From md up the sidebar takes the window's top left corner. */}
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col md:[--ds-header-start:0px]">
          <Outlet />
        </main>
        <TabBar />
      </div>
      <Dialogs />
      <WellbeingNudges />
    </div>
  );
}
