// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ALL_PROFILES } from "@/server/policy/matrix";
import { ADMIN_GROUPS, adminGroups } from "../adminGroups";

const labels = (groups: ReturnType<typeof adminGroups>) =>
  groups.map((group) => [group.title, group.pages.map((page) => page.label)]);

it("shows the three groups to TOPAZE, sent e-mails in log mode only", () => {
  const topaze = { profiles: new Set(["TOPAZE"] as const) };
  expect(labels(adminGroups(topaze, "log"))).toEqual([
    [
      "Accès et réglages",
      ["Comptes", "Alertes, rappels et e-mails", "Paramètres de l'unité locale"],
    ],
    ["Données", ["Importer le classeur", "Exporter vers Excel", "Purge RGPD"]],
    ["Contrôle", ["Journaux", "E-mails envoyés"]],
  ]);
  expect(labels(adminGroups(topaze, "smtp")).at(-1)).toEqual(["Contrôle", ["Journaux"]]);
});

it.each(ALL_PROFILES.filter((profile) => profile !== "TOPAZE"))(
  "gives %s no line, so neither link nor page",
  (profile) => {
    expect(adminGroups({ profiles: new Set([profile]) }, "log")).toEqual([]);
  },
);

it("asks for each page the action that the page itself checks; each leads back to /admin", () => {
  for (const { href, access } of ADMIN_GROUPS.flatMap((group) => group.pages)) {
    const file = join(process.cwd(), "src/app/(app)", href, "page.tsx");
    expect(existsSync(file), href).toBe(true);
    const source = readFileSync(file, "utf8");
    expect(source, href).toContain(`requirePageAccess("${access}")`);
    expect(source, href).toContain('<BackLink href="/admin">Retour à Administration</BackLink>');
  }
});
