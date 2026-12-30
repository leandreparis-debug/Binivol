"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useRef, useState } from "react";
import {
  BadgePlus,
  CalendarPlus,
  FileArchive,
  GraduationCap,
  Hash,
  Heart,
  ListPlus,
  type LucideIcon,
  MessageSquareText,
  Pencil,
  RefreshCw,
  Route,
  ShieldCheck,
  Truck,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { yearlyCheckLabel } from "@/lib/labels";
import { B3_BOX_ID, JOURNAL_FIELD_ID, personHref, type PersonPlace } from "@/lib/personTabs";
import { addTodoHref } from "@/lib/todayAddresses";
import type { TrainingOption } from "../../formations/TrainingForms";
import type { DialogControl } from "./dialogControl";
import { FollowToPseDialog } from "./FollowToPse";
import { type OpenFollowUp, PlanFollowUpDialog } from "./FollowUpTools";
import {
  IdentityDialog,
  NivolDialog,
  type PersonForActions,
  ReturnDialog,
  StatusDialog,
} from "./PersonActions";
import { AddTrainingDialog, AddWishDialog, AppointDialog } from "./TrainingTabTools";

type FormKey =
  "pse" | "training" | "wish" | "appoint" | "followUp" | "identity" | "status" | "return" | "nivol";

export interface ActionsMenuProps {
  person: PersonForActions;
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  trainings: TrainingOption[];
  /** Functions the actor may appoint to: none, no row. */
  functions: TrainingOption[];
  openFollowUp: OpenFollowUp | null;
  /** What is allowed and makes sense for this person, decided by the page. */
  can: {
    addTraining: boolean;
    addWish: boolean;
    joinMission: boolean;
    /** « Suivre jusqu'au PSE ». */
    followToPse: boolean;
    planFollowUp: boolean;
    writeJournal: boolean;
    update: boolean;
    changeStatus: boolean;
    returnFormer: boolean;
    /** « B3 vu », only for somebody who supervises minors. */
    seeB3: boolean;
    correctNivol: boolean;
    gdprExport: boolean;
  };
}

const rowClasses =
  "flex min-h-14 w-full cursor-pointer items-center gap-3.5 rounded-inner py-2 text-left text-body font-semibold text-ink focus-ring hover:bg-band";

function RowLabel({ icon: Icon, label, hint }: { icon: LucideIcon; label: string; hint?: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-pill bg-band"
      >
        <Icon className="size-[18px]" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span>{label}</span> {hint && <span className="text-small font-normal">{hint}</span>}
      </span>
    </>
  );
}

/**
 * « Toutes les actions » on a person: one row per action. The menu closes
 * first, then the form opens; when it closes, the focus comes back to the
 * button of the menu.
 */
export function ActionsMenu({
  person,
  today,
  trainings,
  functions,
  openFollowUp,
  can,
}: ActionsMenuProps) {
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [form, setForm] = useState<FormKey | null>(null);
  /** What to do once the menu is closed, instead of going back to its button. */
  const next = useRef<(() => void) | null>(null);

  const afterMenu = (run: () => void) => {
    next.current = run;
    setMenuOpen(false);
  };
  /** To a field of the page: right here, or on its tab. */
  const goTo = (fieldId: string, place: PersonPlace) => () => {
    const field = document.getElementById(fieldId);
    if (field) field.focus();
    else router.push(personHref(person.ref, place));
  };

  const formRow = (key: FormKey, icon: LucideIcon, label: string, hint?: string) => (
    <li>
      <button
        type="button"
        className={rowClasses}
        onClick={() => {
          afterMenu(() => {
            setForm(key);
          });
        }}
      >
        <RowLabel icon={icon} label={label} {...(hint && { hint })} />
      </button>
    </li>
  );
  const fieldRow = (go: () => void, icon: LucideIcon, label: string) => (
    <li>
      <button
        type="button"
        className={rowClasses}
        onClick={() => {
          afterMenu(go);
        }}
      >
        <RowLabel icon={icon} label={label} />
      </button>
    </li>
  );
  const linkRow = (href: string, icon: LucideIcon, label: string) => (
    <li>
      <Link href={href} className={rowClasses}>
        <RowLabel icon={icon} label={label} />
      </Link>
    </li>
  );

  const control: DialogControl = {
    open: true,
    onOpenChange: (open) => {
      if (!open) setForm(null);
    },
    onCloseAutoFocus: (event) => {
      event.preventDefault();
      trigger.current?.focus();
    },
  };
  const personId = person.id;

  return (
    <>
      <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
        <DialogTrigger asChild>
          <Button ref={trigger} className="lg:w-full">
            Toutes les actions
          </Button>
        </DialogTrigger>
        <DialogContent
          title={person.name}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            const run = next.current;
            if (!run) return;
            next.current = null;
            event.preventDefault();
            run();
          }}
        >
          <ul className="flex flex-col divide-y divide-line border-t border-line">
            {can.addTraining && formRow("training", GraduationCap, "Ajouter une formation")}
            {can.addWish && formRow("wish", Heart, "Ajouter une demande de formation")}
            {can.joinMission &&
              linkRow(
                `/benevoles/missions/nouvelle?personne=${person.ref}`,
                Truck,
                "Ajouter une mission",
              )}
            {can.followToPse && formRow("pse", Route, "Suivre jusqu'au PSE")}
            {functions.length > 0 && formRow("appoint", BadgePlus, "Nommer à une fonction")}
            {can.planFollowUp && formRow("followUp", CalendarPlus, "Planifier un suivi")}
            {linkRow(addTodoHref(person.ref), ListPlus, "Créer une tâche")}
            {can.writeJournal &&
              fieldRow(
                goTo(JOURNAL_FIELD_ID, "journal"),
                MessageSquareText,
                "Écrire dans le journal",
              )}
            {can.update && formRow("identity", Pencil, "Modifier la fiche")}
            {can.changeStatus &&
              formRow("status", RefreshCw, "Changer le statut", "Pause, départ, retour")}
            {can.returnFormer && formRow("return", RefreshCw, "Retour d'un ancien")}
            {can.correctNivol && formRow("nivol", Hash, "Corriger le NIVOL")}
            {can.seeB3 &&
              fieldRow(
                goTo(B3_BOX_ID, "b3"),
                ShieldCheck,
                yearlyCheckLabel("B3", Number(today.slice(0, 4))),
              )}
            {can.gdprExport && (
              <li>
                <a href={`/api/rgpd/${person.ref}`} download className={rowClasses}>
                  <RowLabel icon={FileArchive} label="Exporter les données (RGPD)" />
                </a>
              </li>
            )}
          </ul>
        </DialogContent>
      </Dialog>
      {form === "training" && <AddTrainingDialog {...{ personId, trainings, today, control }} />}
      {form === "wish" && <AddWishDialog {...{ personId, trainings, control }} />}
      {form === "pse" && <FollowToPseDialog {...{ person, control }} />}
      {form === "appoint" && <AppointDialog {...{ personId, functions, today, control }} />}
      {form === "followUp" && (
        <PlanFollowUpDialog {...{ personId, today, control }} open={openFollowUp} />
      )}
      {form === "identity" && <IdentityDialog {...{ person, control }} />}
      {form === "status" && <StatusDialog {...{ person, control }} />}
      {form === "return" && <ReturnDialog {...{ person, control }} />}
      {form === "nivol" && <NivolDialog {...{ person, control }} />}
    </>
  );
}
