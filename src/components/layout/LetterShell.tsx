import { Lock } from "lucide-react";
import { Logo } from "@/components/ui/Logo";

/**
 * Sign-in and access link: the page is the « b. » of the logo. The stem and the
 * bowl are green, the form is the white inside of the letter, the red square is
 * its full stop. `below`: what does not belong to the form (demo accounts).
 * The letter is drawn in CSS (`letter` in globals.css) and grows with its content.
 */
export function LetterShell({
  children,
  below,
}: {
  children: React.ReactNode;
  below?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col items-center bg-band px-3 pt-[clamp(16px,6svh,56px)] pb-10 sm:justify-center sm:px-6 sm:py-8">
      <div className="letter">
        <header className="flex h-(--letter-rise) items-end">
          <span
            aria-hidden="true"
            className="h-full w-(--letter-stroke) origin-bottom animate-letter-stem rounded-t-pill bg-action"
          />
          <Logo size={28} className="mb-5 ml-5 sm:mb-6 sm:ml-6 sm:h-9 sm:w-auto" />
        </header>
        <div className="letter-bowl bg-action p-(--letter-stroke)">
          <main id="contenu" className="letter-counter bg-surface p-5 sm:px-12 sm:py-10">
            {children}
          </main>
        </div>
        <span aria-hidden="true" className="letter-stop animate-letter-stop bg-danger" />
      </div>
      {below && <div className="mt-8 flex w-full justify-center">{below}</div>}
    </div>
  );
}

/** Last line of the form: what the account opens is confidential. */
export function Confidential() {
  return (
    <p className="mt-6 flex items-center gap-2 border-t border-line pt-4 text-small text-ink">
      <Lock aria-hidden="true" className="size-4" />
      Données confidentielles (C3)
    </p>
  );
}
