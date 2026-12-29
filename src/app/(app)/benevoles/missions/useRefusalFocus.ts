"use client";

import { useEffect, useRef } from "react";
import type { FormFeedback } from "@/components/person/useFormAction";

/**
 * After a refusal, the focus goes to the first wrong field of the form, or to
 * its message (`data-form-message`). `ready`: false while the
 * form is sending: its fields are disabled, and the message comes a little before the end.
 */
export function useRefusalFocus(feedback: FormFeedback | null, ready: boolean) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (feedback?.tone !== "danger" || !ready) return;
    const target =
      form.current?.querySelector<HTMLElement>("[aria-invalid=true]") ??
      form.current?.querySelector<HTMLElement>("[data-form-message]");
    target?.focus();
  }, [feedback, ready]);
  return form;
}
