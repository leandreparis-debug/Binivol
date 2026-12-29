import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { chosenMark } from "@/components/ui/Chosen";
import { cn } from "@/lib/cn";
import type { SkillRow } from "@/server/services/skills";

/** The parts of the bar. Pale fills, so each one is drawn in ink; the row says them in words. */
const PARTS = [
  { key: "valid", label: "Valide", fill: "bg-action" },
  { key: "expiring", label: "À recycler", fill: "bg-warn" },
  { key: "expired", label: "Expiré", fill: "bg-danger-soft" },
] as const;

const mark = "rounded-bar border border-ink";

const plural = (n: number, one: string, many: string) =>
  n > 0 ? [`${String(n)} ${n > 1 ? many : one}`] : [];

/** The dialog of a skill gives the focus back to its row. */
export const skillLinkId = (code: string) => `skill-${code}`;

/** « 2 à recycler, 1 expiré »; empty when everybody is up to date. */
function skillWords({ valid, expiring, expired, planned }: SkillRow): string {
  // A row exists because somebody has something on it: only a result is missing.
  if (valid + expiring + expired + planned === 0) return "Résultat à saisir";
  return [
    ...plural(expiring, "à recycler", "à recycler"),
    ...plural(expired, "expiré", "expirés"),
    ...plural(planned, "date prise", "dates prises"),
  ].join(", ");
}

/** « Qui peut faire quoi »: one row per skill, all the bars on the same scale. */
export function SkillList({
  skills,
  names,
  chosen,
}: {
  skills: SkillRow[];
  /** How each skill reads, by code. */
  names: Record<string, string>;
  chosen: string | null;
}) {
  const total = (s: SkillRow) => s.valid + s.expiring + s.expired;
  const max = Math.max(1, ...skills.map(total));
  return (
    <Card>
      <CardHeader className="mb-2">
        <CardTitle>Qui peut faire quoi</CardTitle>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-small">
          {PARTS.map((p) => (
            <li key={p.key} className="inline-flex items-center gap-2">
              <span aria-hidden="true" className={cn("h-3 w-5", mark, p.fill)} />
              {p.label}
            </li>
          ))}
        </ul>
      </CardHeader>
      <CardContent>
        <ul className="-mx-3 flex flex-col divide-y divide-line">
          {skills.map((s) => {
            const open = s.code === chosen;
            const name = names[s.code] ?? s.code;
            const able = s.valid + s.expiring;
            return (
              <li key={s.code} className="py-1">
                <Link
                  id={skillLinkId(s.code)}
                  href={`/benevoles/competences?competence=${s.code}`}
                  scroll={false}
                  aria-current={open ? "true" : undefined}
                  className={cn(
                    "flex flex-col gap-1 rounded-inner px-3 py-2.5 text-ink focus-ring hover:bg-veil",
                    open && [chosenMark, "bg-band"],
                  )}
                >
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 font-semibold wrap-anywhere">{name}</span>
                    <span className="text-section tabular-nums">
                      {able}
                      <span className="sr-only">{able > 1 ? " personnes" : " personne"}</span>
                    </span>
                  </span>
                  <span className="flex flex-wrap justify-between gap-x-3 text-small font-normal">
                    <span className="min-w-0">{s.label !== name && s.label}</span>
                    <span>{skillWords(s)}</span>
                  </span>
                  <span aria-hidden="true" className="mt-1 flex h-3 gap-0.5">
                    {PARTS.filter((p) => s[p.key] > 0).map((p) => (
                      <span
                        key={p.key}
                        data-part={p.key}
                        className={cn("min-w-2", mark, p.fill)}
                        style={{ width: `${String((s[p.key] / max) * 100)}%` }}
                      />
                    ))}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
