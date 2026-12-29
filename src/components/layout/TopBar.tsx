import Link from "next/link";
import { markShape } from "@/components/brand/logoGeometry";
import { Logo } from "@/components/ui/Logo";
import { HeaderTools } from "./HeaderTools";
import { MainNav } from "./MainNav";
import type { ShellProps } from "./types";

/** « b. » of the logo, drawn as a shape: the link already has its name. */
function RoundMark() {
  const { viewBox, glyphs, square } = markShape();
  return (
    <svg aria-hidden="true" viewBox={viewBox} width={44} height={44} className="fill-ink lg:hidden">
      <path d={glyphs.d} transform={glyphs.transform} />
      <rect x={square.x} y={square.y} width={square.size} height={square.size} fill={square.fill} />
    </svg>
  );
}

/**
 * Header on the green band; it scrolls away with the page. Logo, menu and tools
 * from 1024 px; below, the round « b. » and the tools (the menu is `BottomNav`).
 */
export function TopBar({ user, sections, badges, unreadNotifications, canSearch }: ShellProps) {
  return (
    <header className="mx-auto flex w-full max-w-app flex-wrap items-center justify-between gap-x-1.5 gap-y-3.5 px-page py-5 lg:gap-x-3">
      <Link
        href="/"
        aria-label="Binivole, accueil"
        className="inline-flex h-11 min-w-11 items-center justify-center rounded-control text-ink focus-ring max-lg:bg-surface"
      >
        <Logo size={26} decorative className="hidden lg:block" />
        <RoundMark />
      </Link>
      <MainNav sections={sections} {...(badges && { badges })} />
      <HeaderTools user={user} unreadNotifications={unreadNotifications} canSearch={canSearch} />
    </header>
  );
}
