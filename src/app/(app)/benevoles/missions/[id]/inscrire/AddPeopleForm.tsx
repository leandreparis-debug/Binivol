"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import type { MissionCandidate } from "@/server/services/missions";
import { registerPeopleAction } from "../../actions";
import { PeopleField } from "../../PeoplePicker";

/** Puts people on the list of a mission, then goes back to it. */
export function AddPeopleForm({
  missionId,
  date,
  people,
  today,
}: {
  missionId: string;
  date: Date;
  people: MissionCandidate[];
  /** Paris day, `AAAA-MM-JJ`. */
  today: string;
}) {
  const router = useRouter();
  const { pending, feedback, errorOf, run } = useFormAction<{ added: number }>();
  const [saved, setSaved] = useState(false);
  const busy = pending || saved;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const count = selected.size;
  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || count === 0) return;
        run(() => registerPeopleAction({ missionId, personIds: [...selected] }), {
          onSuccess: () => {
            setSaved(true);
            router.replace(`/benevoles/missions/${missionId}`);
          },
        });
      }}
    >
      <PeopleField
        people={people}
        date={date}
        today={today}
        selected={selected}
        onChange={setSelected}
        error={errorOf("personIds")}
      />
      <div className="flex flex-col items-start gap-3">
        <FormMessage feedback={feedback} />
        <Button
          type="submit"
          size="lg"
          loading={busy}
          disabled={busy || count === 0}
          className="max-sm:w-full"
        >
          {count === 0
            ? "Ajouter des personnes"
            : `Ajouter ${count} personne${count > 1 ? "s" : ""}`}
        </Button>
      </div>
    </form>
  );
}
