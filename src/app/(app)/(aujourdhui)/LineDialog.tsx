"use client";

import type { TodayLine } from "@/server/today";
import type { DialogControl } from "../benevoles/[ref]/dialogControl";
import { StatusDialog } from "../benevoles/[ref]/PersonActions";
import { PointDialog, type PointDraft } from "../benevoles/suivi/PointDialog";
import { ValidateTraining } from "../formations/ValidateTraining";
import { GearDialog } from "../parcours/stagiaires/GearDialog";
import { ArrivalDialog, type ArrivalDraft } from "./ArrivalDialog";

export interface LineDialogProps {
  /** The line as the page knows it now, or as it was when it was opened. */
  line: TodayLine;
  /** It left the list since the dialog opened. */
  gone: boolean;
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
  control: DialogControl;
  /** Typed texts, held by the list: closed by mistake, they are kept. */
  pointDraft: PointDraft | undefined;
  onPointDraft: (draft: PointDraft) => void;
  arrivalDraft: ArrivalDraft | undefined;
  onArrivalDraft: (draft: ArrivalDraft) => void;
  /** What was saved, to say on the page. */
  onSaved: (message: string) => void;
  /** The page is up to date after « Recharger ». */
  onReloaded: () => void;
}

/** The dialog behind the button of a line: the same one as on the page of its subject. */
export function LineDialog({
  line,
  gone,
  today,
  control,
  pointDraft,
  onPointDraft,
  arrivalDraft,
  onArrivalDraft,
  onSaved,
  onReloaded,
}: LineDialogProps) {
  const { action } = line;
  const list = { control, onSaved, onReloaded };
  switch (action.type) {
    case "point":
      return (
        <PointDialog
          {...control}
          point={action.point}
          gone={gone}
          today={new Date(`${today}T00:00:00.000Z`)}
          draft={pointDraft}
          onDraft={onPointDraft}
          onSaved={onSaved}
        />
      );
    case "arrival":
      return (
        <ArrivalDialog
          arrival={action}
          reason={line.reason}
          draft={arrivalDraft}
          onDraft={onArrivalDraft}
          {...{ gone, today, control, onSaved }}
        />
      );
    case "result": {
      const { recordId, code, name, start, day, comesBack } = action;
      return (
        <ValidateTraining {...{ recordId, code, name, start, day, comesBack, today }} {...list} />
      );
    }
    case "pause":
      return (
        <StatusDialog
          person={{ ...action.person, pauseUntil: line.day }}
          name={line.title}
          {...list}
        />
      );
    case "gear":
      return (
        <GearDialog
          personId={action.personId}
          name={action.name}
          gear={{ state: "PLANNED", on: action.plannedOn }}
          today={today}
          {...list}
        />
      );
    default:
      return null;
  }
}
