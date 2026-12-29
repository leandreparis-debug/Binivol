import Link from "next/link";
import { Search } from "lucide-react";
import { BellMenu } from "./BellMenu";
import type { ShellProps } from "./types";
import { UserMenu } from "./UserMenu";

/** Concave joint between two white shapes set 15 px apart; it overlaps each by 6.5 px. */
function Connector() {
  return (
    <svg
      aria-hidden="true"
      data-connector=""
      viewBox="163.5 0 28 44"
      width={28}
      height={44}
      className="pointer-events-none -mx-[6.5px] shrink-0 fill-surface"
    >
      <path d="M163.6 6.4C172.6 15.4 182.4 15.4 191.4 6.4V37.6C182.4 28.6 172.6 28.6 163.6 37.6z" />
    </svg>
  );
}

const SEARCH_SHAPE = "h-11 rounded-control bg-surface text-ink focus-ring";

/**
 * Search, bell and account as one continuous white shape. The search is a real
 * field from 1024 px, and a link to the directory below; without access to the
 * directory, it goes away with its joint.
 */
export function HeaderTools({
  user,
  unreadNotifications,
  canSearch,
}: Pick<ShellProps, "user" | "unreadNotifications" | "canSearch">) {
  return (
    <div className="flex shrink-0 items-center">
      {canSearch && (
        <>
          <Link
            href="/benevoles"
            className={`${SEARCH_SHAPE} inline-flex w-[118px] items-center gap-2 px-3.5 text-small font-medium focus-visible:relative focus-visible:z-10 lg:hidden`}
          >
            <Search aria-hidden="true" className="size-[18px] shrink-0" />
            Chercher
            <span className="sr-only"> un bénévole</span>
          </Link>
          <form
            action="/benevoles"
            role="search"
            aria-label="Rechercher un bénévole"
            className="relative hidden focus-within:z-10 lg:block"
          >
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2"
            />
            {/* 898 px: the rest of the header at 1024 px (margins, logo, menu, gaps, bell, account). */}
            <input
              type="search"
              name="q"
              aria-label="Nom, prénom ou NIVOL"
              placeholder="Chercher"
              className={`${SEARCH_SHAPE} w-[clamp(126px,calc(100vw-898px),170px)] pr-2 pl-[38px] text-[16px] placeholder:text-ink [&::-webkit-search-cancel-button]:hidden`}
            />
          </form>
          <Connector />
        </>
      )}
      <BellMenu unread={unreadNotifications} />
      <Connector />
      <UserMenu user={user} />
    </div>
  );
}
