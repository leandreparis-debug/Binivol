import type { TodoOption } from "./types";

/** The projects of a « Projet » select: mine, then those of the others. */
export function ProjectOptions({ projects }: { projects: TodoOption[] }) {
  const groups = [
    { label: "Mes projets", items: projects.filter((p) => p.mine) },
    { label: "Autres projets", items: projects.filter((p) => !p.mine) },
  ];
  return groups.map(
    (group) =>
      group.items.length > 0 && (
        <optgroup key={group.label} label={group.label}>
          {group.items.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </optgroup>
      ),
  );
}
