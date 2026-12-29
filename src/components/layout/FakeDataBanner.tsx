import { FlaskConical } from "lucide-react";

/**
 * Marks a screen whose content is synthetic. Every demo figure must sit under
 * it. The shell shows it once (`AppShell`), never among the actions of a page.
 */
export function FakeDataBanner({ children = "Données fictives" }: { children?: string }) {
  return (
    <span
      data-testid="fake-data"
      className="inline-flex h-7 items-center gap-1.5 rounded-pill bg-warn-soft px-3 text-[13px] font-semibold whitespace-nowrap text-ink [&>svg]:size-3.5"
    >
      <FlaskConical aria-hidden="true" />
      {children}
    </span>
  );
}
