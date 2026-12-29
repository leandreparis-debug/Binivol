import { DropdownMenuContent } from "@/components/ui/DropdownMenu";
import { cn } from "@/lib/cn";

/**
 * Panel of the bell and of the account: under its button from 1024 px, a sheet
 * at the bottom of the screen below (placed by `[data-header-menu]` in
 * globals.css, over the scrim).
 */
export function HeaderMenuContent({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <DropdownMenuContent
      align="end"
      sideOffset={12}
      data-header-menu=""
      className={cn(
        "w-full overflow-y-auto overscroll-contain rounded-t-sheet rounded-b-none px-4 pt-3 pb-[calc(26px+env(safe-area-inset-bottom))] max-lg:max-h-[85dvh]",
        "lg:max-h-(--radix-dropdown-menu-content-available-height) lg:w-[340px] lg:rounded-panel lg:px-3 lg:py-4",
        className,
      )}
      {...props}
    >
      <div
        aria-hidden="true"
        className="mx-auto mb-4 h-[5px] w-10 rounded-pill bg-band lg:hidden"
      />
      {children}
    </DropdownMenuContent>
  );
}

/** Dims the page behind the sheet and takes the tap that closes it. */
export function HeaderMenuScrim({ open }: { open: boolean }) {
  if (!open) return null;
  return <div aria-hidden="true" className="fixed inset-0 z-[45] bg-black/35 lg:hidden" />;
}
