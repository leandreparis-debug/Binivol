import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AUTOMATION_DEFAULTS } from "@/server/automationSettings";
import SettingsPage from "../page";

const overview = vi.hoisted(() => ({ runs: [] as unknown[], settings: {} }));
vi.mock("@/server/auth/page", () => ({ requirePageAccess: () => Promise.resolve({}) }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/services/accounts", () => ({ PROFILE_ORDER: [] }));
vi.mock("@/server/services/automationAdmin", () => ({
  automationOverview: () =>
    Promise.resolve({
      settings: { ...AUTOMATION_DEFAULTS, ...overview.settings },
      rules: [],
      runs: overview.runs,
      failures: [],
    }),
}));
vi.mock("../SettingsForms", () => ({
  AlertRulesForm: ({ rules }: { rules: { label: string }[] }) => (
    <p data-testid="rules">{rules.map((r) => r.label).join(", ")}</p>
  ),
  DigestForm: () => null,
  GreetingsForm: () => null,
  ReminderRuleForm: () => null,
  UrgenceForm: () => null,
}));

describe("/admin/reglages, alert rules", () => {
  it.each([
    ["OFF", false],
    ["ON", true],
  ])("erasure %s: the rule on the erasure is shown: %s", async (sensitiveErasure, shown) => {
    overview.settings = { sensitiveErasure };
    render(await SettingsPage());
    const text = screen.getByTestId("rules").textContent;
    expect(text).toContain("Formation qui expire bientôt");
    expect(text.includes("Données à effacer après le NIVOL")).toBe(shown);
  });
});

describe("/admin/reglages, daily task", () => {
  it("never run: says what is needed, without a fixed hour nor a variable name", async () => {
    render(await SettingsPage());
    const text = screen.getByText(/Pas encore exécutée/).textContent;
    expect(text).toMatch(/code secret/);
    expect(text).toMatch(/appel automatique chaque jour/);
    expect(text).not.toMatch(/CRON_SECRET|UTC|\d+ h/);
  });
});
