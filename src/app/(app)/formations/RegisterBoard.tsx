"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";

interface Board {
  /** Says what was done, at page level: the card used may be gone by then. */
  announce: (text: string) => void;
  /** Takes the focus back to that message. */
  focus: () => void;
}

const BoardContext = createContext<Board>({ announce: () => undefined, focus: () => undefined });

/** To say something at page level, inside a `RegisterBoard`. */
export const useBoard = () => useContext(BoardContext);

/**
 * Around the cards of « À inscrire », or a date beside its list: the
 * confirmation stays when what was used leaves.
 */
export function RegisterBoard({
  children,
  reveal = false,
}: {
  children: React.ReactNode;
  /** Scrolls to a new message: the block may have been read further down. */
  reveal?: boolean;
}) {
  const [message, setMessage] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  const [board] = useState<Board>(() => ({
    announce: setMessage,
    focus: () => status.current?.focus(),
  }));
  useEffect(() => {
    if (reveal && message) status.current?.scrollIntoView({ block: "nearest" });
  }, [reveal, message]);
  return (
    <BoardContext value={board}>
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={
          message
            ? "scroll-mt-24 rounded-inner bg-band px-4 py-3 text-body text-ink focus-ring"
            : "sr-only"
        }
      >
        {message}
      </p>
      {children}
    </BoardContext>
  );
}
