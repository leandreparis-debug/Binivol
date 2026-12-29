"use server";

import { revalidatePath } from "next/cache";
import {
  attendanceSchema,
  cancelMissionSchema,
  createMissionSchema,
  registerSchema,
  removeSchema,
  updateMissionSchema,
} from "@/lib/missions";
import { defineAction } from "@/server/actions/defineAction";
import { getDb } from "@/server/db";
import {
  cancelMission,
  createMission,
  registerPeople,
  removeFromMission,
  saveAttendance,
  updateMission,
} from "@/server/services/missions";

/*
 * Missions and attendance. The service authorises again, person by person when
 * somebody is added, and checks every rule on the locked mission.
 */

const refresh = () => {
  revalidatePath("/benevoles/missions", "layout");
};

export const createMissionAction = defineAction({
  action: "mission.manage",
  input: createMissionSchema,
  handler: async ({ input, actor }) => {
    const id = await createMission(getDb(), actor, input);
    refresh();
    return { id };
  },
});

export const updateMissionAction = defineAction({
  action: "mission.manage",
  input: updateMissionSchema,
  handler: async ({ input, actor }) => {
    await updateMission(getDb(), actor, input);
    refresh();
    return null;
  },
});

export const cancelMissionAction = defineAction({
  action: "mission.manage",
  input: cancelMissionSchema,
  handler: async ({ input, actor }) => {
    await cancelMission(getDb(), actor, input);
    refresh();
    return null;
  },
});

export const registerPeopleAction = defineAction({
  action: "mission.manage",
  input: registerSchema,
  handler: async ({ input, actor }) => {
    const added = await registerPeople(getDb(), actor, input);
    refresh();
    return { added };
  },
});

export const saveAttendanceAction = defineAction({
  action: "mission.manage",
  input: attendanceSchema,
  handler: async ({ input, actor }) => {
    const saved = await saveAttendance(getDb(), actor, input);
    refresh();
    return { saved };
  },
});

export const removeFromMissionAction = defineAction({
  action: "mission.manage",
  input: removeSchema,
  handler: async ({ input, actor }) => {
    await removeFromMission(getDb(), actor, input);
    refresh();
    return null;
  },
});
