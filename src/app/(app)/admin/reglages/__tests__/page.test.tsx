import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AUTOMATION_DEFAULTS } from "@/server/automationSettings";
import SettingsPage from "../page";

const overview = vi.hoisted(() => ({ runs: [] as unknown[] }));
vi.mock("@/server/auth/page", () => ({ requirePageAccess: () => Promise.resolve({}) }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/accounts", () => ({ PROFILE_ORDER: [] }));
vi.mock("@/server/services/automationAdmin", () => ({
  automationOverview: () =>
    Promise.resolve({
      settings: AUTOMATION_DEFAULTS,
      rules: [],
      runs: overview.runs,
      failures: [],
    }),
}));
vi.mock("../SettingsForms", () => ({
  AlertRulesForm: () => null,
  DigestForm: () => null,
  GreetingsForm: () => null,
  ReminderRuleForm: () => null,
  UrgenceForm: () => null,
}));

describe("/admin/reglages, daily task", () => {
  it("never run: says what is needed, without a fixed hour nor a variable name", async () => {
    render(await SettingsPage());
    const text = screen.getByText(/Pas encore exécutée/).textContent;
    expect(text).toMatch(/code secret/);
    expect(text).toMatch(/appel automatique chaque jour/);
    expect(text).not.toMatch(/CRON_SECRET|UTC|\d+ h/);
  });
});
