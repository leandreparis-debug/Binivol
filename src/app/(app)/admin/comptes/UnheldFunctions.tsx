import type { UnheldFunction } from "@/server/policy/concern";

function whatReachesEverybody({ alerts, reminders }: UnheldFunction): string {
  if (alerts && reminders) return "Ses alertes et ses rappels arrivent";
  return alerts ? "Ses alertes arrivent" : "Ses rappels arrivent";
}

/** Quiet notice: the functions nobody holds, whose work then reaches everybody. */
export function UnheldFunctions({ functions }: { functions: UnheldFunction[] }) {
  if (functions.length === 0) return null;
  return (
    <ul
      aria-label="Fonctions sans responsable"
      className="mb-6 flex flex-col gap-1 rounded-inner bg-veil px-4 py-3 text-small text-ink"
    >
      {functions.map((f) => (
        <li key={f.profile}>
          Personne n&apos;a la fonction {f.profile.replace("_", " ")}. {whatReachesEverybody(f)} à
          tout le monde.
          {f.profile === "TOPAZE" &&
            " Plus personne ne peut ouvrir Binitenue, l'application des tenues, sauf par une délégation donnée là-bas."}
        </li>
      ))}
    </ul>
  );
}
