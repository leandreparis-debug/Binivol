import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { MenuRow } from "@/components/layout/MenuRow";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { getEnv } from "@/lib/env";
import { requireActor } from "@/server/auth/actor";
import { adminGroups } from "./adminGroups";

export const metadata: Metadata = { title: "Administration" };
export const dynamic = "force-dynamic";

/** Every administration page the policy allows; 403 when there is none. */
export default async function AdminPage() {
  const groups = adminGroups(await requireActor(), getEnv().MAIL_DRIVER);
  if (groups.length === 0) forbidden();
  return (
    <>
      <PageHeader title="Administration" />
      <div className="grid items-start gap-3 md:grid-cols-2 lg:gap-4 xl:grid-cols-3">
        {groups.map(({ title, pages }) => (
          <Card key={title} className="px-2.5 pt-3.5 pb-2 sm:px-2.5 sm:pt-3.5 sm:pb-2">
            <h2 className="mb-1 px-2 text-[16px] leading-6 font-bold">{title}</h2>
            <ul>
              {pages.map(({ href, label, hint, icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="group flex min-h-14 items-center gap-3.5 rounded-inner px-2 py-1 text-ink focus-ring"
                  >
                    <MenuRow icon={icon} label={label} {...(hint && { hint })} />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}
