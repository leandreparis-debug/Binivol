// @vitest-environment node
import { expect, it } from "vitest";
import type { Profile } from "@/generated/prisma/enums";
import { guidesFor } from "@/server/services/guides";

const order = async (...profiles: Profile[]) =>
  (await guidesFor(new Set(profiles))).map((g) => g.key);

it("every guide for everybody, those of my functions first", async () => {
  expect(await order("LASER", "DIAMANT")).toEqual([
    "LASER",
    "DIAMANT",
    "a-faire.md",
    "TOPAZE",
    "ACTION",
    "FORMAT",
    "FORMAT_GP",
  ]);
  expect(await order()).toHaveLength(7);
  for (const guide of await guidesFor(new Set())) {
    expect(guide.blocks[0]?.type).toBe("h1");
  }
});
