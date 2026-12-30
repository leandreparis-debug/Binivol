"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { LifeBuoy, LogOut, SlidersHorizontal, UserRound } from "lucide-react";
import { signOutAction } from "@/app/(app)/actions";
import { Avatar } from "@/components/ui/Avatar";
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { HeaderMenuContent, HeaderMenuScrim } from "./HeaderMenu";
import { MenuRow } from "./MenuRow";
import type { ShellUser } from "./types";

function splitName(name: string): [string, string] {
  const [first = "", ...rest] = name.trim().split(/\s+/);
  return [first, rest.join(" ")];
}

// The item sets the size and colour of a direct icon: the chevron takes its own.
const ITEM = "group min-h-14 gap-3.5 rounded-inner px-2 py-1 [&>svg]:size-[18px] [&>svg]:text-ink";

/** Account button (initials) and its menu: my account, Administration, help, sign-out. */
export function UserMenu({ user }: { user: ShellUser }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [first, last] = splitName(user.name);

  return (
    // Non-modal, as the bell: the page is not hidden from assistive technologies.
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <HeaderMenuScrim open={open} />
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="relative inline-flex size-11 shrink-0 press cursor-pointer items-center justify-center rounded-control bg-surface focus-ring focus-visible:z-10"
        >
          <Avatar
            firstName={first}
            lastName={last}
            className="size-[34px] border-0 bg-action text-[12px] font-bold text-ink"
          />
          <span className="sr-only">Menu du compte</span>
        </button>
      </DropdownMenuTrigger>
      <HeaderMenuContent>
        <DropdownMenuLabel className="mb-1.5 flex items-center gap-3.5 px-2 text-ink">
          <Avatar
            aria-hidden="true"
            firstName={first}
            lastName={last}
            className="size-[42px] border-0 bg-action text-small font-bold text-ink"
          />
          <span className="min-w-0">
            <span className="block text-section wrap-anywhere text-ink">{user.name}</span>
            <span className="block text-small">Responsable</span>
          </span>
        </DropdownMenuLabel>
        <DropdownMenuItem asChild className={ITEM}>
          <Link href="/moi">
            <MenuRow icon={UserRound} label="Mon compte" />
          </Link>
        </DropdownMenuItem>
        {user.canAdmin && (
          <DropdownMenuItem asChild className={ITEM}>
            <Link href="/admin">
              <MenuRow
                icon={SlidersHorizontal}
                label="Administration"
                hint="Comptes, réglages, imports, journaux"
              />
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild className={ITEM}>
          <Link href="/aide">
            <MenuRow icon={LifeBuoy} label="Aide" />
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={pending}
          className={ITEM}
          onSelect={(event) => {
            event.preventDefault();
            startTransition(async () => {
              await signOutAction({});
            });
          }}
        >
          <MenuRow icon={LogOut} label="Se déconnecter" />
        </DropdownMenuItem>
      </HeaderMenuContent>
    </DropdownMenu>
  );
}
