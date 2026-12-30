import { useState } from "react";

/**
 * A form opened from elsewhere (« Toutes les actions »): it has no button of
 * its own, and gives the focus back to the one that opened it.
 */
export interface DialogControl {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
  /** Saved: called instead of `onOpenChange(false)`, for a list that says so and closes it. */
  onSaved?: () => void;
}

/** State of a dialog: the one given, otherwise its own. */
export function useDialogState(control?: DialogControl): [boolean, (open: boolean) => void] {
  const own = useState(false);
  return control ? [control.open, control.onOpenChange] : own;
}
