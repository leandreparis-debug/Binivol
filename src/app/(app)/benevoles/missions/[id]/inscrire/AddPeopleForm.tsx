"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormMessage, useFormAction } from "@/components/person/useFormAction";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { MissionCandidate } from "@/server/services/missions";
import { registerPeopleAction } from "../../actions";
import { PeopleField } from "../../PeoplePicker";
import { aboveStickyBar, StickyBar } from "@/components/ui/StickyBar";
import { useRefusalFocus } from "@/components/person/useRefusalFocus";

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
  const formRef = useRefusalFocus(feedback, !busy);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const count = selected.size;
  return (
    <form
      ref={formRef}
      noValidate
      className={cn("flex flex-col gap-6", aboveStickyBar(feedback !== null))}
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
      <StickyBar>
        <FormMessage feedback={feedback} />
        <Button
          type="submit"
          size="lg"
          loading={busy}
          disabled={busy || count === 0}
          className="w-full"
        >
          {count === 0
            ? "Ajouter des personnes"
            : `Ajouter ${count} personne${count > 1 ? "s" : ""}`}
        </Button>
      </StickyBar>
    </form>
  );
}
