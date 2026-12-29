"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Button, type ButtonProps } from "@/components/ui/Button";

/** Pages open without a session (see `src/middleware.ts`); elsewhere the visitor is signed in. */
const PUBLIC_PATH = /^\/(connexion|acces|confidentialite)/;
const CANDIDATE_PATH = "/dossier";

const subscribe = () => () => undefined;

/**
 * Way out of the error, 403 and 404 pages: « Aujourd'hui », or the sign-in page
 * for a visitor who may have no session. Nothing in the online dossier: a
 * candidate has no account. The 404 is rendered at build time, so the address
 * is only known in the browser.
 */
export function HomeLink(props: Pick<ButtonProps, "variant" | "className">) {
  const path = useSyncExternalStore(
    subscribe,
    () => window.location.pathname,
    () => "/",
  );
  if (path.startsWith(CANDIDATE_PATH)) return null;
  const signedOut = PUBLIC_PATH.test(path);
  return (
    <Button asChild {...props}>
      <Link href={signedOut ? "/connexion" : "/"}>
        {signedOut ? "Aller à la connexion" : "Retour à Aujourd'hui"}
      </Link>
    </Button>
  );
}
