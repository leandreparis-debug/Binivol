"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import type { ActionResult } from "@/server/actions/defineAction";

/**
 * Reads the token from the address fragment, removes it from the address bar
 * and the history (`history.replaceState`) before anything else, sends it in
 * the body of a POST (Server Action), then goes to the form or to the neutral
 * page. The token stays in memory: a cut network, or too many openings, says
 * nothing about the link, and the same one can be tried again.
 */
export function OpenLink({
  exchange,
}: {
  exchange: (input: { token: string }) => Promise<ActionResult<{ ok: boolean }>>;
}) {
  const router = useRouter();
  const token = useRef<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const open = useCallback(async () => {
    setProblem(null);
    if (!token.current) {
      router.replace("/dossier/lien-invalide");
      return;
    }
    const result = await exchange({ token: token.current }).catch(() => null);
    if (!result) {
      setProblem("Connexion impossible. Vérifie ton réseau et réessaie.");
    } else if (!result.ok && result.code === "RATE_LIMITED") {
      setProblem(result.error);
    } else {
      router.replace(result.ok && result.data.ok ? "/dossier" : "/dossier/lien-invalide");
    }
  }, [exchange, router]);

  useEffect(() => {
    if (token.current !== null) return;
    token.current = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    void open();
  }, [open]);

  if (problem) {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <p role="alert" className="text-body text-ink">
          {problem}
        </p>
        <Button
          type="button"
          size="lg"
          leftIcon={<RotateCw className="size-4" />}
          onClick={() => void open()}
        >
          Réessayer
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center" role="status">
      <Spinner />
      <p className="text-body text-ink-2">Ouverture de ton dossier…</p>
      <noscript>
        <p className="text-body text-ink">
          Active JavaScript dans ton navigateur pour ouvrir ton dossier.
        </p>
      </noscript>
    </div>
  );
}
