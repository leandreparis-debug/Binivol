import type { Profile } from "@/generated/prisma/enums";
import type { DbOrTx } from "../db";
import type { Actor } from "../policy/types";

/**
 * Reads the account and its functions. Null when the account is unknown or
 * deactivated; an active account may have no function at all.
 */
export async function loadActor(db: DbOrTx, userId: string): Promise<Actor | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      active: true,
      profiles: { select: { profile: true } },
    },
  });
  if (!user?.active) return null;
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    profiles: new Set<Profile>(user.profiles.map((p) => p.profile)),
  };
}
