"use client";

import { useEffect, useRef } from "react";
import type { FormFeedback } from "./useFormAction";

/**
 * After a refusal, the focus goes to the first wrong field of the form
 * (`aria-invalid`, or `data-wrong` for a choice), or to its message
 * (`data-form-message`). After a success, to the message when the control
 * used is gone. `ready`: false while the form is sending: its fields are
 * disabled, and the message comes a little before the end.
 */
export function useRefusalFocus(feedback: FormFeedback | null, ready: boolean) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!feedback || !ready) return;
    const message = form.current?.querySelector<HTMLElement>("[data-form-message]");
    if (feedback.tone === "danger") {
      const wrong = form.current?.querySelector<HTMLElement>(
        "[aria-invalid=true], [data-wrong=true]",
      );
      (wrong ?? message)?.focus();
    } else if (document.activeElement === document.body) message?.focus();
  }, [feedback, ready]);
  return form;
}
