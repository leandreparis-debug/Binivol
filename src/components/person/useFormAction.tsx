"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import type { ActionResult } from "@/server/actions/defineAction";

export interface FormFeedback {
  tone: "ok" | "danger";
  text: string;
}

/** The network failed on the way: the server may have saved, or not. */
const LOST_MESSAGE =
  "Connexion perdue. On ne sait pas si c'est enregistré. Vérifie avant de recommencer.";
/** The server failed, or no longer knows this page (a new version is online). */
const FAILED_MESSAGE =
  "Une erreur est survenue. On ne sait pas si c'est enregistré. Recharge la page et vérifie.";

/** `fetch` rejects with a TypeError; React says « Connection closed. » when the answer is cut. */
const isNetworkFailure = (error: unknown) =>
  error instanceof TypeError || (error instanceof Error && error.message === "Connection closed.");

/**
 * Calls a Server Action. When the call itself fails (network, server), the
 * answer is a refusal like another: the form stays as it is, with a message.
 */
export async function guarded<T>(
  call: () => Promise<ActionResult<T>>,
  lost = LOST_MESSAGE,
): Promise<ActionResult<T>> {
  try {
    return await call();
  } catch (error) {
    // A redirect or a 404 asked by the action: Next handles them.
    unstable_rethrow(error);
    return { ok: false, error: isNetworkFailure(error) ? lost : FAILED_MESSAGE };
  }
}

/**
 * Runs a Server Action from a form: pending state, field-by-field errors
 * (from the Zod schema, keyed by field name), a global message, and a
 * refresh of the page on success. `lost` words the lost network for one form.
 * `success` may depend on the answer, when « ok » is not enough to know what
 * happened (an e-mail that did not leave).
 */
export function useFormAction<T>() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<FormFeedback | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const run = (
    call: () => Promise<ActionResult<T>>,
    options: {
      success?: string | ((data: T) => FormFeedback);
      lost?: string;
      onSuccess?: (data: T) => void;
      /** True: this refusal is dealt with by the form (a question to answer), no message. */
      onRefused?: (refusal: { error: string; code?: string }) => boolean;
    } = {},
  ) => {
    startTransition(async () => {
      const result = await guarded(call, options.lost);
      if (result.ok) {
        setFieldErrors({});
        const { success } = options;
        setFeedback(
          typeof success === "function"
            ? success(result.data)
            : success
              ? { tone: "ok", text: success }
              : null,
        );
        options.onSuccess?.(result.data);
        router.refresh();
        return;
      }
      setFieldErrors(result.fieldErrors ?? {});
      if (options.onRefused?.(result)) {
        setFeedback(null);
        return;
      }
      setFeedback({ tone: "danger", text: result.error });
    });
  };

  const errorOf = (field: string) => fieldErrors[field]?.[0];
  const reset = () => {
    setFeedback(null);
    setFieldErrors({});
  };
  return { pending, feedback, errorOf, run, reset };
}

/** Global message of a form (role alert for errors, status for success). */
export function FormMessage({ feedback }: { feedback: FormFeedback | null }) {
  if (!feedback) return null;
  return (
    <p
      role={feedback.tone === "danger" ? "alert" : "status"}
      data-form-message=""
      tabIndex={-1}
      className={cn(
        "rounded-inner text-small font-medium focus-ring",
        feedback.tone === "danger" ? "text-danger-ink" : "text-ok-ink",
      )}
    >
      {feedback.text}
    </p>
  );
}
