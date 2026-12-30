import { BottomNav } from "./BottomNav";
import { DemoDataBanner } from "./DemoDataBanner";
import { SectionNav } from "./SectionNav";
import { SessionKeepAlive } from "./SessionKeepAlive";
import { TodayBadgeProvider, type LateCount } from "./TodayBadge";
import { TopBar } from "./TopBar";
import type { ShellProps } from "./types";

export interface AppShellProps extends ShellProps {
  /** « En retard », as the layout counted it. */
  today: LateCount;
  children: React.ReactNode;
}

/**
 * Green band with the header, then the page on a white sheet that starts with
 * the tabs of the open section. Under 1024 px the menu floats at the bottom: the
 * sheet keeps 100 px free under the content. The first Tab shows a link to the
 * content, past the menu.
 */
export function AppShell({ today, children, ...shell }: AppShellProps) {
  return (
    <TodayBadgeProvider layout={today}>
      <div className="flex min-h-dvh flex-col bg-band">
        <a
          href="#contenu"
          className="fixed top-3 left-3 z-50 inline-flex min-h-11 -translate-y-20 items-center rounded-control border border-ink bg-surface px-5 font-semibold text-ink focus-ring focus:translate-y-0"
        >
          Aller au contenu
        </a>
        <TopBar {...shell} />
        <div className="flex-1 rounded-t-sheet bg-surface lg:rounded-t-[40px]">
          <main
            id="contenu"
            tabIndex={-1}
            className="relative mx-auto w-full max-w-app px-page pt-[18px] pb-[calc(100px+env(safe-area-inset-bottom))] outline-none lg:pt-8 lg:pb-12 [@media(max-height:320px)]:pb-6"
          >
            {/* On the edge of the sheet: it takes no room from the page. */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2">
              <DemoDataBanner />
            </div>
            <SectionNav sections={shell.sections} />
            {children}
          </main>
          <BottomNav sections={shell.sections} {...(shell.badges && { badges: shell.badges })} />
        </div>
        <SessionKeepAlive />
      </div>
    </TodayBadgeProvider>
  );
}
