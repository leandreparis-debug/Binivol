import { ArrowLeft } from "lucide-react";
import Link from "next/link";

/** Way back to the list a page comes from, above its title. */
export function BackLink({ href, children }: { href: string; children: string }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 w-max items-center gap-2 rounded-control text-small text-ink-2 focus-ring hover:text-ink"
    >
      <ArrowLeft aria-hidden="true" className="size-4" /> {children}
    </Link>
  );
}
