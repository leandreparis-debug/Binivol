import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { HeaderTools } from "./HeaderTools";
import { MainNav } from "./MainNav";
import type { ShellProps } from "./types";

/**
 * Header on the green band; it scrolls away with the page. Logo, menu and tools
 * from 1024 px; below, the round « b. » and the tools (the menu is `BottomNav`).
 */
export function TopBar({ user, sections, badges, unreadNotifications, canSearch }: ShellProps) {
  return (
    <header className="mx-auto flex w-full max-w-app flex-wrap items-center justify-between gap-x-4 gap-y-3.5 px-page py-5">
      <Link
        href="/"
        aria-label="Binivole, accueil"
        className="inline-flex h-11 min-w-11 items-center justify-center rounded-control text-ink focus-ring max-lg:bg-surface"
      >
        <Logo size={26} decorative className="hidden lg:block" />
        <span
          aria-hidden="true"
          className="text-[24px] leading-none font-bold tracking-[-0.05em] lg:hidden"
        >
          b<span className="text-danger">.</span>
        </span>
      </Link>
      <MainNav sections={sections} {...(badges && { badges })} />
      <HeaderTools user={user} unreadNotifications={unreadNotifications} canSearch={canSearch} />
    </header>
  );
}
