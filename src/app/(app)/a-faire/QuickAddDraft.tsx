"use client";

import { createContext, useContext, useRef, useState, useTransition } from "react";
import type { TodoOption } from "./types";

/** The task being typed, its chosen options, and the state of its sending. */
function useDraftState() {
  const [text, setText] = useState("");
  const [ignoreDue, setIgnoreDue] = useState(false);
  const [manualDue, setManualDue] = useState("");
  const [manualAssignees, setManualAssignees] = useState<string[]>([]);
  const [manualProject, setManualProject] = useState("");
  const [person, setPerson] = useState<TodoOption | null>(null);
  // What will be linked, from the first instant: `person` is only shown once she is found.
  const link = useRef<Promise<TodoOption | null> | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [pending, startTransition] = useTransition();
  // `pending` also lasts while the page refreshes: this is the sending alone.
  const sending = useRef(false);
  return {
    text,
    setText,
    ignoreDue,
    setIgnoreDue,
    manualDue,
    setManualDue,
    manualAssignees,
    setManualAssignees,
    manualProject,
    setManualProject,
    person,
    setPerson,
    link,
    optionsOpen,
    setOptionsOpen,
    error,
    setError,
    announce,
    setAnnounce,
    pending,
    startTransition,
    sending,
  };
}

const DraftContext = createContext<ReturnType<typeof useDraftState> | null>(null);

/**
 * Keeps the draft of `QuickAdd` while the user goes from one page of tasks to
 * another: each page mounts its own field, under its title, but the layout
 * holds what is typed, and receives the answer of a sending left behind.
 */
export function QuickAddDraftProvider({ children }: { children: React.ReactNode }) {
  return <DraftContext value={useDraftState()}>{children}</DraftContext>;
}

export function useQuickAddDraft() {
  const draft = useContext(DraftContext);
  if (!draft) throw new Error("QuickAdd needs a QuickAddDraftProvider above it");
  return draft;
}
