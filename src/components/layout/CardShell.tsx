import { Logo } from "@/components/ui/Logo";

/**
 * Sign-in, access link and refused dossier link: one white card on the pale
 * green of the application. `note`: the quiet line under it. `below`: what is
 * not part of the page itself (demo accounts).
 */
export function CardShell({
  children,
  note,
  below,
}: {
  children: React.ReactNode;
  note: React.ReactNode;
  below?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-band px-4 py-6">
      <div className="m-auto flex w-full flex-col items-center gap-6">
        <main
          id="contenu"
          className="w-full max-w-[400px] rounded-card bg-surface px-6 py-8 sm:px-8 sm:py-10"
        >
          <Logo size={26} className="mb-8" />
          {children}
        </main>
        <footer className="text-center text-small text-balance text-ink">{note}</footer>
        {below}
      </div>
    </div>
  );
}
