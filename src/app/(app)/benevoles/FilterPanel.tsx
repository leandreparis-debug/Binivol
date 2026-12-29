"use client";

import { useId, useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import type { PersonStatus } from "@/generated/prisma/enums";
import { Button } from "@/components/ui/Button";
import { filterClasses, SteadyLabel, tabClasses } from "@/components/ui/Chosen";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { aboveDialogBar, DialogBar } from "@/components/ui/StickyBar";
import { cn } from "@/lib/cn";
import { activeFilters, type DirectoryQuery } from "@/lib/directoryFilters";
import type { SkillOption } from "@/server/services/directorySkills";

type Side = "avec" | "sans";

/** The address keeps 10 skills per side. */
const MAX_SKILLS = 10;

const SITUATIONS: [PersonStatus, string][] = [
  ["ACTIVE", "Actif"],
  ["PAUSED", "En pause"],
];
const OTHER_SITUATIONS: [PersonStatus, string][] = [
  ["SUSPENDED", "Suspendus"],
  ["INACTIVE", "Inactifs"],
  ["LEFT", "Partis"],
];
const MODES: Record<Side, [string, string]> = {
  avec: ["Toutes", "L'une ou l'autre"],
  sans: ["Sans l'une ou l'autre", "Sans aucune"],
};

function toggled<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

export const peopleCount = (count: number) => `${String(count)} bénévole${count > 1 ? "s" : ""}`;

function Choice({
  chosen,
  onClick,
  children,
  ...rest
}: {
  chosen: boolean;
  onClick: () => void;
  children: string;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onClick}
      className={cn(filterClasses(chosen), "disabled:cursor-not-allowed disabled:opacity-50")}
      {...rest}
    >
      <SteadyLabel>{children}</SteadyLabel>
    </button>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-body font-semibold text-ink">
        {label}
      </p>
      {children}
    </div>
  );
}

function SkillGroup({
  side,
  query,
  skills,
  onChange,
}: {
  side: Side;
  query: DirectoryQuery;
  skills: readonly SkillOption[];
  onChange: (query: DirectoryQuery) => void;
}) {
  const other = side === "avec" ? "sans" : "avec";
  const { codes, any } = query[side];
  const toggle = (code: string) => {
    onChange({
      ...query,
      [side]: { codes: toggled(codes, code), any },
      [other]: { ...query[other], codes: query[other].codes.filter((c) => c !== code) },
    });
  };
  return (
    <Group label={side === "avec" ? "Avec" : "Sans"}>
      <div className="flex flex-wrap gap-2">
        {skills.map(({ code, label }) => (
          <Choice
            key={code}
            title={label}
            chosen={codes.includes(code)}
            disabled={codes.length >= MAX_SKILLS && !codes.includes(code)}
            onClick={() => {
              toggle(code);
            }}
          >
            {code}
          </Choice>
        ))}
      </div>
      {codes.length > 1 && (
        <div className="flex flex-wrap gap-1 rounded-[26px] bg-band p-1">
          {MODES[side].map((label, i) => {
            const chosen = any === (i === 1);
            return (
              <button
                key={label}
                type="button"
                aria-pressed={chosen}
                onClick={() => {
                  onChange({ ...query, [side]: { codes, any: i === 1 } });
                }}
                className={cn(tabClasses(chosen), "w-auto grow")}
              >
                <SteadyLabel>{label}</SteadyLabel>
              </button>
            );
          })}
        </div>
      )}
    </Group>
  );
}

export interface FilterPanelProps {
  query: DirectoryQuery;
  /** People matching the query. */
  total: number;
  /** The most held first. */
  skills: readonly SkillOption[];
  canSeeArchived: boolean;
  onChange: (query: DirectoryQuery) => void;
  triggerRef?: React.Ref<HTMLButtonElement>;
}

/** « Filtres » and its panel. Each choice applies at once. */
export function FilterPanel({ triggerRef, ...props }: FilterPanelProps) {
  const count = activeFilters(props.query).length;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          ref={triggerRef}
          size="lg"
          variant={count > 0 ? "primary" : "soft"}
          leftIcon={<SlidersHorizontal className="size-4" aria-hidden="true" />}
        >
          {count > 0 ? `Filtres ${String(count)}` : "Filtres"}
        </Button>
      </DialogTrigger>
      <DialogContent title="Filtres" aria-describedby={undefined}>
        <PanelBody {...props} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted with the dialog: what is folded starts afresh each time. */
function PanelBody({
  query,
  total,
  skills,
  canSeeArchived,
  onChange,
}: Omit<FilterPanelProps, "triggerRef">) {
  const [othersOpen] = useState(
    query.archives || OTHER_SITUATIONS.some(([status]) => query.statut.includes(status)),
  );
  const situation = ([status, label]: [PersonStatus, string]) => (
    <Choice
      key={status}
      chosen={query.statut.includes(status)}
      onClick={() => {
        onChange({ ...query, statut: toggled(query.statut, status) });
      }}
    >
      {label}
    </Choice>
  );
  const flag = (key: "formateur" | "mineur" | "archives", label: string) => (
    <Choice
      chosen={query[key]}
      onClick={() => {
        onChange({ ...query, [key]: !query[key] });
      }}
    >
      {label}
    </Choice>
  );
  const see = total > 0 ? `Voir ${peopleCount(total)}` : "Personne ne correspond";
  return (
    <div className={cn("flex flex-col gap-5", aboveDialogBar)}>
      <Group label="Situation">
        <div className="flex flex-wrap gap-2">{SITUATIONS.map(situation)}</div>
      </Group>
      <SkillGroup side="avec" query={query} skills={skills} onChange={onChange} />
      <SkillGroup side="sans" query={query} skills={skills} onChange={onChange} />
      <Group label="Seulement les">
        <div className="flex flex-wrap gap-2">
          {flag("formateur", "Formateurs")}
          {flag("mineur", "Mineurs")}
        </div>
      </Group>
      <details open={othersOpen} className="group/others">
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control text-body font-semibold text-ink focus-ring">
          Autres filtres
          <ChevronDown
            aria-hidden="true"
            className="size-4 transition-transform group-open/others:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="mt-1 flex flex-wrap gap-2">
          {OTHER_SITUATIONS.map(situation)}
          {canSeeArchived && flag("archives", "Archivés")}
        </div>
      </details>
      <p role="status" className="sr-only">
        {total > 0 ? peopleCount(total) : see}
      </p>
      <DialogBar>
        <Button
          variant="soft"
          className="flex-1"
          onClick={() => {
            const none = { codes: [], any: false };
            onChange({
              ...query,
              statut: [],
              perimetre: [],
              avec: none,
              sans: none,
              echeance: null,
              indicateur: null,
              mineur: false,
              formateur: false,
              archives: false,
            });
          }}
        >
          Effacer
        </Button>
        <DialogClose asChild>
          <Button className="flex-2">{see}</Button>
        </DialogClose>
      </DialogBar>
    </div>
  );
}
