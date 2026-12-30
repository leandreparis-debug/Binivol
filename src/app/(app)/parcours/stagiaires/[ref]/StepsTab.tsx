import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { formatDayInWords } from "@/lib/dates";
import { personHref } from "@/lib/personTabs";
import { isoDay } from "@/lib/todos";
import type { TraineePage } from "@/server/services/trainees";
import type { TrainingLine } from "@/server/services/personProfile";
import type { ModuleStep } from "@/server/trainees";
import { Section } from "../../../benevoles/[ref]/parts";
import { knownDates } from "../../../formations/dateText";
import { ValidateTraining } from "../../../formations/ValidateTraining";
import { gearText, moduleName, moduleText, postText, pseText, pseToCheck } from "../../traineeText";
import { GearDialog } from "../GearDialog";
import { PostDialog } from "../PostDialog";
import { RegisterStep } from "../RegisterStep";
import { StepBar } from "../StepBar";
import type { TraineeOffers } from "../TraineeList";
import { StopTrackDialog } from "./StopTrackDialog";

/** The focus comes back to the card once a button of it is gone. */
const card = { tabIndex: -1, "data-focus-after": "", className: "focus-ring scroll-mt-4" };

function Step({
  title,
  text,
  state,
  children,
}: {
  title: string;
  text: string;
  state: ModuleStep["state"];
  /** Its button. */
  children?: React.ReactNode;
}) {
  return (
    <li className="flex min-h-[68px] items-center gap-3 py-3 first:pt-0 last:pb-0">
      <StepBar state={state} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-semibold">{title}</span>
        <span className="text-small">{text}</span>
      </span>
      {children && <span className="shrink-0">{children}</span>}
    </li>
  );
}

/** « Étapes »: the core modules, the gear and the post, then the PSE. */
export function StepsTab({
  person,
  track,
  lines,
  offers,
  day,
}: {
  person: { id: string; ref: string; name: string };
  track: TraineePage;
  /** Her training lines, for « Valider ». */
  lines: readonly TrainingLine[];
  offers: TraineeOffers;
  day: Date;
}) {
  const { steps } = track;
  const { modules, gear, post, pse, ready, missing } = steps;
  const { id: personId, name } = person;
  const validate = (recordId: string | null, code: string) => {
    const line = lines.find((l) => l.id === recordId);
    return (
      line && (
        <ValidateTraining
          recordId={line.id}
          code={code}
          name={name}
          start={line.date && isoDay(line.date)}
          day={line.lastDay && isoDay(line.lastDay)}
          today={isoDay(day)}
          comesBack={line.comesBackAfterMiss}
        />
      )
    );
  };
  const toCheck = pseToCheck(steps);
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <Section title="Tronc commun" {...card}>
          <ul className="flex flex-col divide-y divide-line">
            {modules.map((module) => {
              const { referenceId, label, state } = module;
              const code = moduleName(module);
              return (
                <Step key={referenceId} title={code} text={moduleText(module, day)} state={state}>
                  {state === "MISSING" ? (
                    <RegisterStep
                      personId={personId}
                      name={name}
                      training={{ referenceId, name: code, label }}
                      dates={knownDates(offers.dates, referenceId, day)}
                    />
                  ) : (
                    validate(module.recordId, code)
                  )}
                </Step>
              );
            })}
          </ul>
        </Section>
        <Section title="Terrain" {...card}>
          <ul className="flex flex-col divide-y divide-line">
            <Step title="Découverte du matériel" text={gearText(gear, day)} state={gear.state}>
              <GearDialog
                personId={personId}
                name={name}
                gear={{ state: gear.state, on: gear.on && isoDay(gear.on) }}
                today={isoDay(day)}
              />
            </Step>
            <Step
              title="Stagiaire sur un poste de secours"
              text={[postText(steps, day), post.name].filter(Boolean).join(", ")}
              state={post.state}
            >
              {post.missionId ? (
                <Button asChild size="sm" variant="soft">
                  <Link
                    href={`/benevoles/missions/${post.missionId}`}
                    aria-label={`Voir la mission ${post.name ?? ""}`}
                  >
                    Voir
                  </Link>
                </Button>
              ) : (
                gear.state === "DONE" && (
                  <PostDialog
                    personId={personId}
                    personRef={person.ref}
                    name={name}
                    posts={offers.posts}
                  />
                )
              )}
            </Step>
          </ul>
        </Section>
      </div>
      <Section title="PSE" id="pse" {...card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <p>{pseText(steps, day)}</p>
            {toCheck && <p className="rounded-inner bg-danger-soft px-3 py-2">{toCheck}</p>}
            {track.pseWish && pse.state === "MISSING" && <p>Une demande de PSE est notée.</p>}
          </div>
          {validate(pse.recordId, "PSE")}
          {missing.some((m) => m.kind === "ARRIVAL") && (
            <Button asChild size="sm" variant="soft">
              <Link href={personHref(person.ref, "arrivee")}>Finir l&apos;arrivée</Link>
            </Button>
          )}
          {ready && pse.state === "MISSING" && offers.pse && (
            <RegisterStep
              pse
              personId={personId}
              name={name}
              training={{
                referenceId: offers.pse.id,
                name: offers.pse.code,
                label: offers.pse.label,
              }}
              dates={knownDates(offers.dates, offers.pse.id, day)}
            />
          )}
        </div>
      </Section>
      <div>
        <StopTrackDialog
          personId={personId}
          name={name}
          registeredOn={pse.state === "REGISTERED" && pse.on ? formatDayInWords(pse.on, day) : null}
          wish={track.pseWish}
        />
      </div>
    </div>
  );
}
