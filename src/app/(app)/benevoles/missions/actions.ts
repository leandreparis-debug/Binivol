"use server";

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
import { refreshToday } from "@/server/refreshToday";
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

export const createMissionAction = defineAction({
  action: "mission.manage",
  input: createMissionSchema,
  handler: async ({ input, actor }) => {
    const id = await createMission(getDb(), actor, input);
    refreshToday();
    return { id };
  },
});

export const updateMissionAction = defineAction({
  action: "mission.manage",
  input: updateMissionSchema,
  handler: async ({ input, actor }) => {
    const outcome = await updateMission(getDb(), actor, input);
    if (outcome.status === "saved") refreshToday();
    return outcome;
  },
});

export const cancelMissionAction = defineAction({
  action: "mission.manage",
  input: cancelMissionSchema,
  handler: async ({ input, actor }) => {
    await cancelMission(getDb(), actor, input);
    refreshToday();
    return null;
  },
});

export const registerPeopleAction = defineAction({
  action: "mission.manage",
  input: registerSchema,
  handler: async ({ input, actor }) => {
    const added = await registerPeople(getDb(), actor, input);
    refreshToday();
    return { added };
  },
});

export const saveAttendanceAction = defineAction({
  action: "mission.manage",
  input: attendanceSchema,
  handler: async ({ input, actor }) => {
    const saved = await saveAttendance(getDb(), actor, input);
    refreshToday();
    return { saved };
  },
});

export const removeFromMissionAction = defineAction({
  action: "mission.manage",
  input: removeSchema,
  handler: async ({ input, actor }) => {
    await removeFromMission(getDb(), actor, input);
    refreshToday();
    return null;
  },
});
