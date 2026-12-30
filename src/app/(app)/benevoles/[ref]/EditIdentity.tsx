"use client";

import { useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { IdentityDialog, type PersonForActions } from "./PersonActions";

/** « Modifier la fiche » in « Coordonnées »: the same form as in « Toutes les actions ». */
export function EditIdentity({ person }: { person: PersonForActions }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        aria-haspopup="dialog"
        variant="soft"
        leftIcon={<Pencil aria-hidden="true" className="size-4" />}
        className="sm:self-start"
        onClick={() => {
          setOpen(true);
        }}
      >
        Modifier la fiche
      </Button>
      {open && (
        <IdentityDialog
          person={person}
          control={{
            open,
            onOpenChange: setOpen,
            onCloseAutoFocus: (event) => {
              event.preventDefault();
              button.current?.focus();
            },
          }}
        />
      )}
    </>
  );
}
