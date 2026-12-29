import { Logo } from "@/components/ui/Logo";
import { cn } from "@/lib/cn";

/**
 * Pages without a menu (sign-in, access link, candidate's dossier, on-site
 * mode): green band with the logo, then the page on the white sheet. The logo
 * and the content share the same narrow column.
 */
export function PlainShell({
  children,
  footer,
  className,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Width of the column. */
  className?: string;
}) {
  const column = cn("mx-auto w-full max-w-lg px-5", className);
  return (
    <div className="flex min-h-dvh flex-col bg-band">
      <header className={cn(column, "flex min-h-18 items-center")}>
        <Logo size={24} />
      </header>
      <div className="flex flex-1 flex-col rounded-t-sheet bg-surface lg:rounded-t-[40px]">
        <main id="contenu" className={cn(column, "flex-1 pt-6 pb-10")}>
          {children}
        </main>
        {footer}
      </div>
    </div>
  );
}
