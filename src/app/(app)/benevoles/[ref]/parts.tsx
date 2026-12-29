/* Small pieces shared by the header and the tabs of a person page. */

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";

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

/** A card with its title, named for screen readers. */
export function Section({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Card role="region" aria-label={title} className={className}>
      <CardHeader>
        <CardTitle as="h2">{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
