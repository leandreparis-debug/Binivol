import type { Metadata } from "next";
import Link from "next/link";
import { Award, Download } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { TabNav } from "@/components/person/TabNav";
import { Card, CardContent } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { filterClasses, SteadyLabel } from "@/components/ui/Chosen";
import { EmptyState } from "@/components/ui/EmptyState";
import { cn } from "@/lib/cn";
import { toParisDay } from "@/lib/dates";
import type { RawParams } from "@/lib/directoryFilters";
import { REFERENCE_CATEGORY_LABELS } from "@/lib/labels";
import { MATRIX_TONE } from "@/lib/matrix";
import { personHref } from "@/lib/personTabs";
import { requirePageAccess } from "@/server/auth/page";
import { getDb } from "@/server/db";
import { canSome } from "@/server/policy/can";
import { skillNames } from "@/server/services/directorySkills";
import { MATRIX_CATEGORIES, matrixView, type MatrixView } from "@/server/services/matrix";
import { skillsView } from "@/server/services/skills";
import { MatrixTable } from "./MatrixTable";
import { SkillList } from "./SkillList";
import { SkillPeople } from "./SkillPeople";

export const metadata: Metadata = { title: "Compétences" };
export const dynamic = "force-dynamic";

const PATH = "/benevoles/competences";
const TABLE = `${PATH}?vue=tableau`;

const first = (raw: string | string[] | undefined) => (Array.isArray(raw) ? raw[0] : raw);

/**
 * « Compétences », a tab of « Bénévoles »: who can do what, by skill (the
 * people of `?competence=` beside the list), or as a table (`?vue=tableau`).
 */
export default async function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  const actor = await requirePageAccess("training.read");
  const raw = await searchParams;
  const table = first(raw.vue) === "tableau";
  const category = MATRIX_CATEGORIES.find((c) => c === first(raw.categorie)) ?? null;
  const code = first(raw.competence)?.toUpperCase() ?? null;
  return (
    <>
      <PageHeader
        title="Bénévoles"
        subtitle="Ce que chacun sait faire, et ce qui est à recycler."
      />
      <div className="flex flex-col gap-6">
        <TabNav
          label="Vue"
          active={table ? "table" : "skills"}
          tabs={[
            { key: "skills", label: "Par compétence", href: PATH },
            { key: "table", label: "En tableau", href: TABLE },
          ]}
        />
        {table ? (
          <SkillTable
            view={await matrixView(getDb(), actor, { category })}
            canExport={canSome(actor, "training.matrix.export")}
          />
        ) : (
          <BySkill
            {...await skillsView(getDb(), actor, code)}
            names={await skillNames(getDb())}
            code={code}
          />
        )}
      </div>
    </>
  );
}

function BySkill({
  skills,
  people,
  names,
  code,
}: Awaited<ReturnType<typeof skillsView>> & {
  names: Record<string, string>;
  code: string | null;
}) {
  if (skills.length === 0) {
    return (
      <EmptyState
        icon={<Award />}
        title="Aucune compétence pour l'instant."
        description="Elles arrivent avec les formations et les fonctions des bénévoles."
      />
    );
  }
  const skill = skills.find((s) => s.code === code);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <SkillList skills={skills} names={names} chosen={skill?.code ?? null} />
      {skill ? (
        <SkillPeople
          key={skill.code}
          skill={skill}
          name={names[skill.code] ?? skill.code}
          people={people}
        />
      ) : (
        <EmptyState
          className="sticky top-4 max-lg:hidden"
          icon={<Award />}
          title="Choisis une compétence"
          description="Tu verras ici qui l'a, et qui doit la recycler."
        />
      )}
    </div>
  );
}

/**
 * The table (step 13): present people, suspended ones included, × trainings.
 * Headers stay in place while scrolling; the table scrolls with the keyboard;
 * on a phone, one card per person. With `training.write` on a person, a click
 * on her cell opens her lines of this training (add, change, remove).
 */
function SkillTable({ view, canExport }: { view: MatrixView; canExport: boolean }) {
  const { category } = view;
  const filters = [null, ...MATRIX_CATEGORIES].map((c) => ({
    href: c ? `${TABLE}&categorie=${c}` : TABLE,
    label: c ? REFERENCE_CATEGORY_LABELS[c] : "Toutes",
    active: c === category,
  }));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Catégories de la matrice">
          <ul className="flex flex-wrap gap-2">
            {filters.map((f) => (
              <li key={f.href}>
                <Link
                  href={f.href}
                  aria-current={f.active ? "page" : undefined}
                  className={filterClasses(f.active)}
                >
                  <SteadyLabel>{f.label}</SteadyLabel>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {canExport && (
          <a
            href={`/api/exports/matrice${category ? `?categorie=${category}` : ""}`}
            download
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-ink bg-surface px-4 text-small font-medium text-ink focus-ring hover:bg-veil"
          >
            <Download aria-hidden="true" className="size-4" /> Exporter la vue (CSV)
          </a>
        )}
      </div>
      <p className="text-body text-ink" role="status">
        {view.rows.length} bénévole{view.rows.length > 1 ? "s" : ""} × {view.columns.length}{" "}
        formation{view.columns.length > 1 ? "s" : ""}
      </p>
      {/* Desktop: the table (cells editable with `training.write`). */}
      <MatrixTable view={view} today={toParisDay().toISOString().slice(0, 10)} />
      {/* Phone: one card per person, only the held competences. */}
      <ul className="flex flex-col gap-3 md:hidden" data-testid="matrix-mobile">
        {view.rows.map((r) => {
          const held = r.cells.filter((c) => c.tone !== "none");
          return (
            <li key={r.id}>
              <Card>
                <CardContent className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <Link
                      href={personHref(r.ref, "formations")}
                      className="inline-flex min-h-11 items-center text-body font-semibold text-ink underline-offset-4 focus-ring hover:underline"
                    >
                      {r.name}
                    </Link>
                    {r.status === "SUSPENDED" && <Chip>Suspendu</Chip>}
                  </div>
                  {held.length === 0 ? (
                    <p className="text-small text-muted">Aucune formation de cette catégorie.</p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {held.map((c) => (
                        <li
                          key={c.label}
                          className={cn("rounded-inner px-2 py-1 text-small", MATRIX_TONE[c.tone])}
                        >
                          {c.label}
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}
