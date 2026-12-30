"use server";

import { reminderRuleSchema, settingsFormSchema } from "@/lib/settingsForms";
import { defineAction } from "@/server/actions/defineAction";
import { getDb } from "@/server/db";
import { refreshToday } from "@/server/refreshToday";
import { saveAutomationSettings, updateReminderRule } from "@/server/services/automationAdmin";

/* /admin/reglages (step 12): `setting.manage` and `reminderRule.manage`. */

export const saveSettingsAction = defineAction({
  action: "setting.manage",
  input: settingsFormSchema,
  handler: async ({ input, actor }) => {
    await saveAutomationSettings(getDb(), actor, input);
    refreshToday();
    return null;
  },
});

export const saveReminderRuleAction = defineAction({
  action: "reminderRule.manage",
  input: reminderRuleSchema,
  handler: async ({ input, actor }) => {
    await updateReminderRule(getDb(), actor, input);
    refreshToday();
    return null;
  },
});
