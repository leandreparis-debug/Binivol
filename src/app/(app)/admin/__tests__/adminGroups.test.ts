// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ALL_PROFILES } from "@/server/policy/matrix";
import { ADMIN_GROUPS, adminGroups } from "../adminGroups";

const labels = (groups: ReturnType<typeof adminGroups>) =>
  groups.map((group) => [group.title, group.pages.map((page) => page.label)]);

it("shows the three groups, sent e-mails in log mode only", () => {
  const topaze = { profiles: new Set(["TOPAZE"] as const) };
  expect(labels(adminGroups(topaze, "log"))).toEqual([
    [
      "Accès et réglages",
      ["Comptes", "Alertes, rappels et e-mails", "Paramètres de l'unité locale"],
    ],
    ["Données", ["Importer le classeur", "Exporter vers Excel", "Purge RGPD"]],
    ["Contrôle", ["Journaux", "E-mails"]],
  ]);
  expect(labels(adminGroups(topaze, "smtp")).at(-1)).toEqual(["Contrôle", ["Journaux"]]);
});

it("gives every account the same lines, even without a function", () => {
  const all = adminGroups({ profiles: new Set(["TOPAZE"] as const) }, "log");
  expect(adminGroups({ profiles: new Set() }, "log")).toEqual(all);
  for (const profile of ALL_PROFILES)
    expect(adminGroups({ profiles: new Set([profile]) }, "log"), profile).toEqual(all);
});

it("asks for each page the action that the page itself checks; each has the title of its line, and leads back to /admin", () => {
  for (const { href, label, access } of ADMIN_GROUPS.flatMap((group) => group.pages)) {
    const file = join(process.cwd(), "src/app/(app)", href, "page.tsx");
    expect(existsSync(file), href).toBe(true);
    const source = readFileSync(file, "utf8");
    expect(source, href).toContain(`requirePageAccess("${access}")`);
    expect(source, href).toContain(`title: "${label}"`);
    expect(source, href).toContain(`title="${label}"`);
    expect(source, href).toContain('<BackLink href="/admin">Administration</BackLink>');
  }
});
