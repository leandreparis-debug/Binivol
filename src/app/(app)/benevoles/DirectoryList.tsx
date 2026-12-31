"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Phone } from "lucide-react";
import type { PersonStatus } from "@/generated/prisma/enums";
import { ContactButtons } from "@/components/person/ContactButtons";
import { QualificationPills } from "@/components/person/QualificationPills";
import { Avatar } from "@/components/ui/Avatar";
import { CheckboxBox } from "@/components/ui/Checkbox";
import { Chip } from "@/components/ui/Chip";
import { IconButton } from "@/components/ui/IconButton";
import { StatusDot } from "@/components/ui/StatusDot";
import { cn } from "@/lib/cn";
import { formatDate, TIME_ZONE } from "@/lib/dates";
import type { DirectoryQuery } from "@/lib/directoryFilters";
import { personHref } from "@/lib/personTabs";
import { phoneHref } from "@/lib/phone";
import { toVolunteerStatus } from "@/lib/status";
import type { SettleItem } from "@/server/services/directory";
import { SelectionBar, selectionText } from "./SelectionBar";

/** A directory line as sent to the client (only what the actor may see). */
export interface DirectoryItem {
  id: string;
  ref: string;
  firstName: string;
  lastName: string;
  /** The name shown. */
  name: string;
  status: PersonStatus;
  email: string | null;
  phone: string | null;
  archived: boolean;
  canOpen: boolean;
  /** « Peut faire »: codes, read with `names`. */
  canDo: string[];
  lastMission: Date | null;
  /** Missions done over the last 12 months. */
  missions12: number;
  /** The most urgent first. */
  toSettle: SettleItem[];
}

const CAPTION = "Annuaire des bénévoles";
/** Skills shown on a row, then « +N ». */
const MAX_SKILLS = 6;

const PROBLEM_LABELS: Record<
  Exclude<SettleItem["kind"], "EXPIRED" | "EXPIRING" | "DUE">,
  string
> = {
  NIVOL_MISSING: "NIVOL manquant",
  NIVOL_INVALID: "NIVOL à vérifier",
  NO_PARENTAL_AUTH: "Autorisation parentale manquante",
  NO_EMAIL: "E-mail manquant",
  NO_BIRTH_DATE: "Date de naissance manquante",
};

type Names = Readonly<Record<string, string>>;

function settleLabel({ kind, code }: SettleItem, names: Names): string {
  const name = names[code ?? ""] ?? code ?? "";
  // A label may already begin with « Formation ».
  if (kind === "EXPIRED")
    return name === code ? `Formation ${name} expirée` : `${name} : date dépassée`;
  if (kind === "EXPIRING") return `${name} à recycler`;
  if (kind === "DUE") return `${name} à faire`;
  return PROBLEM_LABELS[kind];
}

/** The item to name: the one the shortcut is about, otherwise the most urgent. */
function firstToSettle(items: readonly SettleItem[], shortcut: DirectoryQuery["raccourci"]) {
  const wanted =
    shortcut === "recycler"
      ? items.find((i) => i.code !== null)
      : shortcut === "corriger"
        ? items.find((i) => i.code === null)
        : undefined;
  return wanted ?? items[0];
}

function ToSettle({
  items,
  shortcut,
  names,
}: {
  items: readonly SettleItem[];
  names: Names;
  shortcut: DirectoryQuery["raccourci"];
}) {
  // A date is taken: nothing to settle, except in the list of those to renew (ADR-103).
  const left = shortcut === "recycler" ? items : items.filter((i) => !i.plannedOn);
  const first = firstToSettle(left, shortcut);
  if (!first) return null;
  const others = left.length - 1;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink">
      <Chip
        tone={first.kind === "EXPIRED" ? "danger" : "warn"}
        className="h-auto min-h-7 py-0.5 font-medium whitespace-normal"
      >
        {settleLabel(first, names)}
      </Chip>
      {first.plannedOn && <span>date prise le {formatDate(first.plannedOn)}</span>}
      {others > 0 && <span>{`et ${String(others)} autre${others > 1 ? "s" : ""}`}</span>}
    </div>
  );
}

const dayMonth = new Intl.DateTimeFormat("fr-FR", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "long",
});

/** « 5 novembre », with its year when it is not this one. */
function shortDay(date: Date, today: Date): string {
  const day = dayMonth.format(date).replace(/^1 /, "1er ");
  const year = date.getUTCFullYear();
  return year === today.getUTCFullYear() ? day : `${day} ${String(year)}`;
}

function Name({ item, className }: { item: DirectoryItem; className?: string }) {
  const classes = "text-body font-semibold wrap-anywhere text-ink";
  if (!item.canOpen) return <span className={classes}>{item.name}</span>;
  return (
    <Link
      href={personHref(item.ref)}
      className={cn(
        "inline-flex min-h-11 items-center rounded-inner underline-offset-4 focus-ring hover:underline",
        classes,
        className,
      )}
    >
      {item.name}
    </Link>
  );
}

function Status({ item, always }: { item: DirectoryItem; always: boolean }) {
  const usual = item.status === "ACTIVE" && !always;
  if (usual && !item.archived) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3">
      {!usual && <StatusDot status={toVolunteerStatus(item.status)} />}
      {item.archived && <span className="text-small text-ink">Archivée</span>}
    </div>
  );
}

function Tick({
  label,
  checked,
  onChange,
  inputRef,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  return (
    <label className="relative inline-flex size-11 cursor-pointer items-center justify-center">
      <input
        ref={inputRef}
        type="checkbox"
        className="peer sr-only"
        aria-label={label}
        checked={checked}
        onChange={onChange}
      />
      <CheckboxBox />
    </label>
  );
}

const HEADERS = ["Nom", "Peut faire", "Activité sur 12 mois", "À régler", "Contact"];

/**
 * One page of people: a table from 1024 px, with a selection; under it, short
 * rows. Mounted again when the address changes, which empties the selection.
 */
export function DirectoryList({
  items,
  query,
  today,
  names,
}: {
  items: DirectoryItem[];
  query: DirectoryQuery;
  today: Date;
  /** How each skill reads, by code. */
  names: Names;
}) {
  const [selected, setSelected] = useState<readonly string[]>([]);
  const named = (codes: readonly string[]) => codes.map((code) => names[code] ?? code);
  const tickAll = useRef<HTMLInputElement>(null);
  const chosen = items.filter((i) => selected.includes(i.ref));
  const allChosen = chosen.length === items.length;
  // The people of an old « apres= » address may be gone.
  if (items.length === 0) {
    return <p className="text-body text-ink">Cette page est vide. Reviens à la première page.</p>;
  }
  return (
    <div>
      <div className="hidden rounded-card px-2 py-1 card-edge lg:block">
        <table className="w-full border-collapse text-left text-small text-ink">
          <caption className="sr-only">{CAPTION}</caption>
          <thead>
            <tr>
              <th scope="col" className="w-11">
                <Tick
                  inputRef={tickAll}
                  label="Choisir toute la page"
                  checked={allChosen}
                  onChange={() => {
                    setSelected(allChosen ? [] : items.map((i) => i.ref));
                  }}
                />
              </th>
              {HEADERS.map((header) => (
                <th key={header} scope="col" className="px-2 py-3 font-semibold">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const ticked = selected.includes(item.ref);
              return (
                <tr key={item.id} className={cn("border-t border-line", ticked && "bg-band/50")}>
                  <td>
                    <Tick
                      label={`Choisir ${item.name}`}
                      checked={ticked}
                      onChange={() => {
                        setSelected(
                          ticked
                            ? selected.filter((ref) => ref !== item.ref)
                            : [...selected, item.ref],
                        );
                      }}
                    />
                  </td>
                  <td className="min-w-36 px-2 py-2">
                    <Name item={item} />
                    <Status item={item} always />
                  </td>
                  <td className="px-2 py-2">
                    <QualificationPills
                      codes={named(item.canDo.slice(0, MAX_SKILLS))}
                      extra={Math.max(0, item.canDo.length - MAX_SKILLS)}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <p className="text-body font-semibold">
                      {item.missions12 > 0
                        ? `${String(item.missions12)} mission${item.missions12 > 1 ? "s" : ""}`
                        : "Aucune mission"}
                    </p>
                    {item.lastMission && <p>Dernière le {shortDay(item.lastMission, today)}</p>}
                  </td>
                  <td className="px-2 py-2">
                    <ToSettle items={item.toSettle} shortcut={query.raccourci} names={names} />
                  </td>
                  <td className="w-70 min-w-70 px-2 py-2">
                    <ContactButtons name={item.name} phone={item.phone} email={item.email} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul aria-label={CAPTION} className="flex flex-col divide-y divide-line lg:hidden">
        {items.map((item) => (
          <li key={item.id} className="relative flex items-center gap-3 py-3">
            <Avatar
              aria-hidden="true"
              firstName={item.firstName}
              lastName={item.lastName}
              className="size-11"
            />
            <div className="min-w-0 flex-1">
              {/* The whole row opens the person; the buttons stay above. */}
              <Name item={item} className="min-h-6 after:absolute after:inset-0" />
              <p className="text-small wrap-anywhere text-ink">
                {item.canDo.length > 0
                  ? named(item.canDo).join(", ")
                  : "Peut faire : rien pour l'instant"}
              </p>
              <Status item={item} always={false} />
              <div className="mt-1 empty:hidden">
                <ToSettle items={item.toSettle} shortcut={query.raccourci} names={names} />
              </div>
            </div>
            <div className="relative max-sm:hidden">
              <ContactButtons name={item.name} phone={item.phone} email={item.email} />
            </div>
            {item.phone && (
              <IconButton
                asChild
                aria-label={`Appeler ${item.name}`}
                className="border-0 bg-band sm:hidden"
              >
                <a href={phoneHref(item.phone)}>
                  <Phone aria-hidden="true" className="size-5" />
                </a>
              </IconButton>
            )}
          </li>
        ))}
      </ul>

      {/* Always there, so that a screen reader hears it from the first person chosen. */}
      <p role="status" className="sr-only">
        {chosen.length > 0 && selectionText(chosen)}
      </p>
      {chosen.length > 0 && (
        <SelectionBar
          people={chosen}
          query={query}
          onCancel={() => {
            setSelected([]);
            tickAll.current?.focus();
          }}
        />
      )}
    </div>
  );
}
