import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Profile } from "@/generated/prisma/enums";
import { parseGuide, type GuideBlock } from "@/lib/guideMarkdown";
import { PROFILE_ORDER } from "./accounts";

/** The guides of docs/guides shown on /aide (step 15), one per function. */
const FILES: Record<Profile, string> = {
  TOPAZE: "topaze.md",
  ACTION: "action.md",
  LASER: "laser.md",
  FORMAT: "format.md",
  FORMAT_GP: "format-gp.md",
  DIAMANT: "diamant.md",
};

/** The guide about what everybody does, « Aujourd'hui ». */
const COMMON_FILES = ["a-faire.md"] as const;

async function readGuide(file: string): Promise<GuideBlock[]> {
  try {
    return parseGuide(await readFile(join(process.cwd(), "docs", "guides", file), "utf8"));
  } catch {
    return [{ type: "p" as const, content: [{ text: "Guide indisponible.", bold: false }] }];
  }
}

/** Every guide for everybody: those of her functions, the common ones, then the others. */
export async function guidesFor(
  profiles: ReadonlySet<Profile>,
): Promise<{ key: string; profile: Profile | null; blocks: GuideBlock[] }[]> {
  const ofFunction = (profile: Profile) => ({ key: profile, profile, file: FILES[profile] });
  const ordered = [
    ...PROFILE_ORDER.filter((p) => profiles.has(p)).map(ofFunction),
    ...COMMON_FILES.map((file) => ({ key: file, profile: null, file })),
    ...PROFILE_ORDER.filter((p) => !profiles.has(p)).map(ofFunction),
  ];
  return Promise.all(
    ordered.map(async ({ key, profile, file }) => ({
      key,
      profile,
      blocks: await readGuide(file),
    })),
  );
}
