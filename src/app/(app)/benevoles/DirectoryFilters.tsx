"use client";

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { CalendarPlus, Download, X } from "lucide-react";
import { CopyEmails } from "@/components/person/CopyEmails";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel, tabClasses } from "@/components/ui/Chosen";
import { SearchInput } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import {
  activeFilters,
  directoryHref,
  parseDirectoryQuery,
  type DirectoryQuery,
  type Shortcut,
} from "@/lib/directoryFilters";
import type { DashboardIndicator } from "@/lib/indicators";
import type { SkillOption } from "@/server/services/directorySkills";
import { proposeHref } from "../formations/proposeHref";
import { directoryExportHref } from "./exportHref";
import { FilterPanel, peopleCount } from "./FilterPanel";

const DEBOUNCE_MS = 300;

const SHORTCUT_LABELS: [Shortcut | null, string][] = [
  [null, "Tous"],
  ["recycler", "À recycler"],
  ["secouristes", "Secouristes"],
  ["corriger", "Fiche à corriger"],
  ["stagiaires", "Stagiaires"],
];
const SORTS: [DirectoryQuery["tri"], string][] = [
  ["nom", "Nom"],
  ["mission", "Dernière mission"],
];

export interface DirectoryFiltersProps {
  query: DirectoryQuery;
  /** People matching the query, all pages. */
  total: number;
  /** Totals with the same search and filters, without a shortcut and with each. */
  shortcuts: Record<"tous" | Shortcut, number>;
  skills: readonly SkillOption[];
  /** How each skill reads, by code. */
  names: Readonly<Record<string, string>>;
  /** For the label of `?indicateur=`. */
  indicators: readonly DashboardIndicator[];
  canSeeArchived: boolean;
  /** Everybody the query finds, all pages, up to a limit. */
  emails: { emails: string[]; without: number };
  canExport: boolean;
  /** The one training these people lack (« sans »): dates of it can be proposed to them. */
  propose?: string | null;
  /** The list. */
  children: React.ReactNode;
}

/** « Copier les e-mails » and « Exporter » for the whole result, all pages. */
function WholeResult({
  query,
  total,
  emails: { emails, without },
  canExport,
  propose,
  className,
}: Pick<DirectoryFiltersProps, "query" | "total" | "emails" | "canExport" | "propose"> & {
  className: string;
}) {
  return (
    <div className={cn("flex-wrap items-center gap-2", className)}>
      <CopyEmails emails={emails} />
      {propose && total > 0 && (
        <Button asChild variant="outline">
          <Link href={proposeHref(propose, query)}>
            <CalendarPlus aria-hidden="true" className="size-4" /> Proposer des dates
          </Link>
        </Button>
      )}
      {without > 0 && (
        <p className="text-small text-ink">
          {`${String(without)} personne${without > 1 ? "s" : ""} sans e-mail`}
        </p>
      )}
      {emails.length + without < total && (
        <p className="text-small text-ink">
          Seuls les {emails.length} premiers e-mails sont copiés.
        </p>
      )}
      {canExport && (
        <Button asChild variant="outline">
          <a href={directoryExportHref(query)} download>
            <Download aria-hidden="true" className="size-4" /> Exporter la liste (CSV)
          </a>
        </Button>
      )}
    </div>
  );
}

/** A plain click on a link to another page here: not a call, a download or a new tab. */
function leavesThePage(event: MouseEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
  const link = (event.target as Element).closest("a");
  return (
    link !== null &&
    link.origin === window.location.origin &&
    !link.hasAttribute("download") &&
    link.target !== "_blank"
  );
}

/**
 * Search, shortcuts, filters and sort, above the list. Everything lives in the
 * address (shareable, back button) and any change restarts from the first
 * page. A choice shows at once (`useOptimistic`), so a second one made before
 * the answer adds to it.
 */
export function DirectoryFilters({
  query,
  total,
  shortcuts,
  skills,
  names,
  indicators,
  canSeeArchived,
  emails,
  canExport,
  propose,
  children,
}: DirectoryFiltersProps) {
  const router = useRouter();
  const [pending, startNavigation] = useTransition();
  const [shown, setShown] = useOptimistic(query);
  const [typed, setTyped] = useState(query.q);
  const [focused, setFocused] = useState(false);
  const [lastQ, setLastQ] = useState(query.q);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filterButton = useRef<HTMLButtonElement>(null);

  // The search changed elsewhere (back button, « Effacer »). Never under the fingers of who types.
  if (query.q !== lastQ) {
    setLastQ(query.q);
    if (!focused) setTyped(query.q);
  }

  const stopTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stopTimer, []);

  // A link followed while the search waits, anywhere on the page: the search would bring back here.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (timer.current && event.target instanceof Element && leavesThePage(event)) {
        stopTimer();
        setTyped(query.q);
      }
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
    };
  }, [query.q]);

  /** Goes to this query, with what is typed even when its delay is not over. */
  const go = (next: DirectoryQuery, search = typed) => {
    stopTimer();
    const target = { ...next, q: search.trim(), apres: null };
    startNavigation(() => {
      setShown(target);
      router.replace(directoryHref(target), { scroll: false });
    });
  };
  // What the delayed search starts from: the last choices, not those of the first key.
  const latest = useRef(go);
  const latestShown = useRef(shown);
  useEffect(() => {
    latest.current = go;
    latestShown.current = shown;
  });

  const onSearch = (value: string) => {
    setTyped(value);
    stopTimer();
    timer.current = setTimeout(() => {
      latest.current(latestShown.current, value);
    }, DEBOUNCE_MS);
  };

  // On a phone the shortcuts scroll sideways: the chosen one is in view, wherever it was chosen.
  const shortcutRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = shortcutRow.current;
    const chosen = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row || !chosen) return;
    const [box, item] = [row.getBoundingClientRect(), chosen.getBoundingClientRect()];
    if (item.left < box.left || item.right > box.right)
      row.scrollLeft += item.left - box.left - (box.width - item.width) / 2;
  }, [shown.raccourci]);

  const filters = activeFilters(shown, indicators, names);
  const whole = { query, total, emails, canExport, propose };

  return (
    // With people chosen, the bar has its own buttons, and its place at the end of the page.
    <div className="group/directory flex flex-col gap-4 lg:has-data-selection:pb-20">
      <section aria-label="Recherche et filtres" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
          <div className="flex min-w-0 grow basis-80 items-center gap-2">
            <SearchInput
              aria-label="Chercher un nom ou un NIVOL"
              placeholder="Nom ou NIVOL"
              maxLength={100}
              value={typed}
              onChange={(e) => {
                onSearch(e.target.value);
              }}
              onFocus={() => {
                setFocused(true);
              }}
              onBlur={() => {
                setFocused(false);
              }}
              className="min-w-0 flex-1"
            />
            <FilterPanel
              query={shown}
              total={total}
              skills={skills}
              names={names}
              canSeeArchived={canSeeArchived}
              onChange={go}
              triggerRef={filterButton}
            />
          </div>
          <div
            ref={shortcutRow}
            role="group"
            aria-label="Accès rapides"
            className="-mx-page flex max-w-[100vw] [scrollbar-width:none] gap-2 overflow-x-auto px-page py-1 sm:mx-0 sm:flex-wrap sm:px-0"
          >
            {SHORTCUT_LABELS.map(([key, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={shown.raccourci === key}
                onClick={() => {
                  go({ ...shown, raccourci: key });
                }}
                className={cn(filterClasses(shown.raccourci === key), "shrink-0 whitespace-nowrap")}
              >
                <SteadyLabel>{`${label} ${String(shortcuts[key ?? "tous"])}`}</SteadyLabel>
              </button>
            ))}
          </div>
        </div>
        {filters.length > 0 && (
          <ul aria-label="Filtres choisis" className="flex flex-wrap gap-2">
            {filters.map((filter) => (
              <li key={filter.key}>
                <button
                  type="button"
                  aria-label={`Retirer : ${filter.label}`}
                  onClick={() => {
                    // This button goes away with its filter.
                    filterButton.current?.focus();
                    const params = new URLSearchParams(filter.removeHref.split("?")[1]);
                    go(parseDirectoryQuery(Object.fromEntries(params)));
                  }}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-mark border border-ink bg-surface pr-3 pl-4 text-left text-small font-semibold text-ink focus-ring hover:bg-band"
                >
                  {filter.label}
                  <X aria-hidden="true" className="size-4 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p role="status" className="text-section text-ink">
          {peopleCount(total)}
        </p>
        {total > 0 && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <WholeResult
              {...whole}
              className="hidden lg:flex lg:group-has-data-selection/directory:hidden"
            />
            <div
              // The list of a phone does not show the missions.
              className={cn("flex items-center gap-3", shown.tri === "nom" && "max-lg:hidden")}
            >
              <span aria-hidden="true" className="text-small text-ink max-sm:hidden">
                Trier par
              </span>
              <div
                role="group"
                aria-label="Trier par"
                className="flex gap-1 rounded-[26px] bg-band p-1"
              >
                {SORTS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={shown.tri === key}
                    onClick={() => {
                      go({ ...shown, tri: key });
                    }}
                    className={tabClasses(shown.tri === key)}
                  >
                    <SteadyLabel>{label}</SteadyLabel>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div
        aria-busy={pending}
        className={cn("transition-opacity motion-reduce:transition-none", pending && "opacity-60")}
      >
        {children}
      </div>
      {total > 0 && <WholeResult {...whole} className="flex lg:hidden" />}
      <p aria-live="polite" className="sr-only">
        {pending ? "Recherche en cours…" : ""}
      </p>
    </div>
  );
}
