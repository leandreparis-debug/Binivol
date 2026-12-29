"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import type { TodoOption } from "./types";

/** The task being typed, its chosen options, and the state of its sending. */
function useDraftState() {
  const [text, setText] = useState("");
  const [manualDue, setManualDue] = useState("");
  const [manualAssignees, setManualAssignees] = useState<string[]>([]);
  const [manualProject, setManualProject] = useState("");
  const [person, setPerson] = useState<TodoOption | null>(null);
  // What will be linked, from the first instant: `person` is only shown once she is found.
  const link = useRef<Promise<TodoOption | null> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [pending, startTransition] = useTransition();
  // `pending` also lasts while the page refreshes: this is the sending alone.
  const sending = useRef(false);
  // The dialog « Nouvelle tâche », and the button of the page that gets the focus back.
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  // What is typed now, for the answer of a sending.
  const latestText = useRef(text);
  useEffect(() => {
    latestText.current = text;
  }, [text]);
  return {
    text,
    setText,
    manualDue,
    setManualDue,
    manualAssignees,
    setManualAssignees,
    manualProject,
    setManualProject,
    person,
    setPerson,
    link,
    error,
    setError,
    announce,
    setAnnounce,
    pending,
    startTransition,
    sending,
    open,
    setOpen,
    opener,
    latestText,
  };
}

const DraftContext = createContext<ReturnType<typeof useDraftState> | null>(null);

/**
 * Keeps the draft of « Ajouter » while the user closes the dialog or goes from
 * one tab to another: the layout holds what is typed, and receives the answer
 * of a sending left behind.
 */
export function QuickAddDraftProvider({ children }: { children: React.ReactNode }) {
  return <DraftContext value={useDraftState()}>{children}</DraftContext>;
}

export function useQuickAddDraft() {
  const draft = useContext(DraftContext);
  if (!draft) throw new Error("QuickAdd needs a QuickAddDraftProvider above it");
  return draft;
}
