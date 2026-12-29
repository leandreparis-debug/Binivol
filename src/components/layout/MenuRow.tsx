import { ChevronRight, type LucideIcon } from "lucide-react";

/** Content of a menu line: icon on a green disc, label, optional hint, chevron. */
export function MenuRow({
  icon: Icon,
  label,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
}) {
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-pill bg-band group-hover:bg-action group-data-[highlighted]:bg-action"
      >
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold">{label}</span>
        {hint && <span className="block text-[13px] leading-[18px]">{hint}</span>}
      </span>
      <ChevronRight aria-hidden="true" className="size-[18px] shrink-0" />
    </>
  );
}
