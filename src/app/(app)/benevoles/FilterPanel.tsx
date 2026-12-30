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

/** Skills shown at first on each side, with the chosen ones. */
const FIRST_SKILLS = 8;
/** The address keeps 10 skills per side. */
const MAX_SKILLS = 10;

const SITUATIONS: [PersonStatus, string][] = [
  ["ACTIVE", "Actif"],
  ["PAUSED", "En pause"],
  ["SUSPENDED", "Suspendu"],
  ["INACTIVE", "Inactif"],
  ["LEFT", "Parti"],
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
  names,
  onChange,
}: {
  side: Side;
  query: DirectoryQuery;
  skills: readonly SkillOption[];
  names: Readonly<Record<string, string>>;
  onChange: (query: DirectoryQuery) => void;
}) {
  const other = side === "avec" ? "sans" : "avec";
  const { codes, any } = query[side];
  const [all, setAll] = useState(false);
  // Chosen since the panel opened: they stay in place once taken off, and keep the focus.
  const [kept, setKept] = useState<readonly string[]>(codes);
  const isFirst = (skill: SkillOption, i: number) => i < FIRST_SKILLS || kept.includes(skill.code);
  const shown = all ? skills : skills.filter(isFirst);
  const toggle = (code: string) => {
    setKept([...kept, code]);
    onChange({
      ...query,
      [side]: { codes: toggled(codes, code), any },
      [other]: { ...query[other], codes: query[other].codes.filter((c) => c !== code) },
    });
  };
  return (
    <Group label={side === "avec" ? "Avec" : "Sans"}>
      <div className="flex flex-wrap gap-2">
        {shown.map(({ code, label }) => (
          <Choice
            key={code}
            title={label}
            chosen={codes.includes(code)}
            disabled={codes.length >= MAX_SKILLS && !codes.includes(code)}
            onClick={() => {
              toggle(code);
            }}
          >
            {names[code] ?? code}
          </Choice>
        ))}
        {skills.length > FIRST_SKILLS && (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => {
              setAll(!all);
            }}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-2 text-small font-semibold text-ink underline underline-offset-4 focus-ring"
          >
            Toutes les compétences
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-4 transition-transform motion-reduce:transition-none",
                all && "rotate-180",
              )}
            />
          </button>
        )}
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
  names: Readonly<Record<string, string>>;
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

/** Mounted with the dialog: the skills are folded again each time. */
function PanelBody({
  query,
  total,
  skills,
  names,
  canSeeArchived,
  onChange,
}: Omit<FilterPanelProps, "triggerRef">) {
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
  const trainees = query.raccourci === "stagiaires";
  const see = total > 0 ? `Voir ${peopleCount(total)}` : "Personne ne correspond";
  return (
    <div className={cn("flex flex-col gap-5", aboveDialogBar)}>
      <Group label="Situation">
        <div className="flex flex-wrap gap-2">
          {SITUATIONS.map(situation)}
          <Choice
            chosen={trainees}
            onClick={() => {
              onChange({ ...query, raccourci: trainees ? null : "stagiaires" });
            }}
          >
            Stagiaire
          </Choice>
          {canSeeArchived && flag("archives", "Archivé")}
        </div>
      </Group>
      <SkillGroup side="avec" query={query} skills={skills} names={names} onChange={onChange} />
      <SkillGroup side="sans" query={query} skills={skills} names={names} onChange={onChange} />
      <Group label="Seulement les">
        <div className="flex flex-wrap gap-2">
          {flag("formateur", "Formateurs")}
          {flag("mineur", "Mineurs")}
        </div>
      </Group>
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
              // The one shortcut that this panel shows.
              raccourci: trainees ? null : query.raccourci,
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
