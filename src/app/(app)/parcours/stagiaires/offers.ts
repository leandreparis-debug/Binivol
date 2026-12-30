import type { DbOrTx } from "@/server/db";
import type { Actor } from "@/server/policy/types";
import { comingPosts } from "@/server/services/parcours";
import { PSE_CODES } from "@/server/services/trainees";
import { trainingDates } from "@/server/services/trainingDates";
import { referenceOptions } from "@/server/services/trainings";
import type { TraineeOffers } from "./TraineeList";

/** What the buttons of a page offer: dates, posts and the PSE, loaded only when one needs them. */
export async function loadOffers(
  db: DbOrTx,
  actor: Actor,
  needs: { dates: boolean; posts: boolean; pse: boolean },
  day: Date,
): Promise<TraineeOffers> {
  const [dates, posts, trainings] = await Promise.all([
    needs.dates || needs.pse ? trainingDates(db, actor, day).then((d) => d.upcoming) : [],
    needs.posts ? comingPosts(db, actor, day) : [],
    needs.pse ? referenceOptions(db, { kind: "TRAINING" }) : [],
  ]);
  const [pse] = PSE_CODES.flatMap((code) => trainings.filter((t) => t.code === code));
  return {
    dates,
    posts: posts.map(({ id, name, date, startTime, endTime, place }) => ({
      id,
      name,
      date,
      startTime,
      endTime,
      place,
    })),
    pse: pse ? { id: pse.id, code: pse.code, label: pse.label } : null,
  };
}
