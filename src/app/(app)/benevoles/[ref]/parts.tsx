/* Small pieces shared by the header and the tabs of a person page. */

import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle, type CardProps } from "@/components/ui/Card";

export const UNKNOWN = <span className="text-muted">Non renseigné</span>;

/** One line of a `<dl>`: « Non renseigné » when there is nothing. */
export function Info({ label, children }: { label: string; children: React.ReactNode }) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-small text-muted">{label}</dt>
      <dd className="text-body text-ink">{empty ? UNKNOWN : children}</dd>
    </div>
  );
}

export function Mono({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-mono">{children}</span>;
}

/** A card with its title, named for screen readers. `aside`: at the right of the title. */
export function Section({
  title,
  aside,
  children,
  ...rest
}: Omit<CardProps, "title"> & { title: string; aside?: React.ReactNode }) {
  return (
    <Card role="region" aria-label={title} {...rest}>
      <CardHeader>
        <CardTitle as="h2">{title}</CardTitle>
        {aside}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** « Détail », at the right of the title of a card; `label` says of what. */
export function DetailLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="-my-2 inline-flex min-h-11 min-w-11 items-center justify-end rounded-inner text-small font-semibold underline underline-offset-4 focus-ring"
    >
      Détail
    </Link>
  );
}
