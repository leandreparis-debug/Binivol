import { cn } from "@/lib/cn";

/**
 * The button that saves a long form, always in view: at the bottom of the
 * screen, above the floating menu, until the end of the form is reached.
 * On a very low screen (zoom at 400 %) it stays at the end of the form.
 */
export function StickyBar({
  floating = true,
  children,
}: {
  /** False: at its place in the form, when there is nothing to save. */
  floating?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "z-30 mx-auto flex w-full max-w-md flex-col gap-2 rounded-panel bg-surface",
        floating &&
          "sticky bottom-[calc(84px+env(safe-area-inset-bottom))] p-2 shadow-pop lg:bottom-6 [@media(max-height:320px)]:static",
      )}
    >
      {children}
    </div>
  );
}

/**
 * For the form around: the focused control is never behind the bar. `tall`:
 * the bar also holds a message, and possibly a second button.
 */
export const aboveStickyBar = (tall: boolean) =>
  tall
    ? "[&_:is(a,button,input,select,textarea)]:scroll-mb-56"
    : "[&_:is(a,button,input,select,textarea)]:scroll-mb-24";

/**
 * The buttons of a dialog, always in view at its bottom. It covers the
 * padding of `DialogContent`, hence the negative offsets.
 */
export function DialogBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky -bottom-6 z-20 -mx-6 -mb-6 flex flex-wrap justify-end gap-2 bg-surface px-6 pt-3 pb-6 max-sm:bottom-[calc(-1.5rem-env(safe-area-inset-bottom))] max-sm:-mx-5 max-sm:mb-[calc(-1.5rem-env(safe-area-inset-bottom))] max-sm:px-5 max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))] [@media(max-height:320px)]:static">
      {children}
    </div>
  );
}

/** For the form around: neither the focused control nor the message is behind the buttons. */
export const aboveDialogBar =
  "[&_:is(a,button,input,select,textarea,[data-form-message])]:scroll-mb-28";
