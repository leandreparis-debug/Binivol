import { PROFILE_LABELS, POLICY_ACTION_LABELS } from "@/lib/labels";
import {
  ALL_PROFILES,
  ANY,
  CONDITION_LABELS,
  MATRIX,
  MATRIX_ACTIONS,
  type ActionRule,
} from "./matrix";

export const PERMISSIONS_DOC_PATH = "docs/permissions.md";

const TARGET_LABELS = {
  none: "—",
  person: "une personne",
  personAndFunction: "une personne et une nomination",
  todo: "une tâche",
  todoOrList: "une tâche, un projet ou sa propre liste",
  todoProject: "un projet",
} as const;

/** Who holds the action: one part per grant. */
function holders(rule: ActionRule): string {
  return rule.grants
    .map((grant) => {
      const who = grant.profiles === ANY ? "Tout compte actif" : grant.profiles.join(", ");
      return `${who} : ${CONDITION_LABELS[grant.when].toLowerCase()}`;
    })
    .join(" ; ");
}

/**
 * Renders docs/permissions.md from the matrix. Pure and deterministic: a test
 * compares its output with the committed file (`pnpm docs:permissions`).
 */
export function renderPermissionsDoc(): string {
  const rows = MATRIX_ACTIONS.map((action) => {
    const rule: ActionRule = MATRIX[action];
    return `| ${POLICY_ACTION_LABELS[action]} (\`${action}\`) | ${TARGET_LABELS[rule.target]} | ${holders(rule)} |`;
  });
  const functions = ALL_PROFILES.map((p) => `- **${p}** : ${PROFILE_LABELS[p]}`);

  return [
    "<!-- Fichier généré par `pnpm docs:permissions` depuis src/server/policy/matrix.ts. Ne pas modifier à la main. -->",
    "",
    "# Droits d'accès",
    "",
    "## La règle",
    "",
    "**Tout responsable qui a un compte actif voit tout et peut tout modifier.** Cela comprend les fiches archivées, les données sensibles, le résultat du B3, les comptes, les journaux, les exports et la purge.",
    "",
    "- Sans compte, ou avec un compte désactivé, rien n'est permis.",
    "- Une action sur une personne est refusée si la personne n'est pas précisée ou n'existe pas.",
    "- Chaque consultation de données sensibles reste enregistrée avec son auteur dans `access_logs`.",
    "- Les règles métier restent les mêmes pour tous : délai de 7 jours pour annuler une intégration, âge, motifs obligatoires, confirmations.",
    "",
    "Les droits sont décidés par `can()` (`src/server/policy/can.ts`), fonction pure, à partir de la matrice `src/server/policy/matrix.ts`. Les listes appliquent la même règle en SQL (`src/server/policy/visibility.ts`).",
    "",
    "## L'exception : les tâches privées",
    "",
    "Une tâche est privée quand elle n'est dans aucun projet et n'est confiée à personne d'autre que son auteur. Seul son auteur la voit et la modifie. Pour les autres, elle est introuvable (404).",
    "",
    "Une tâche confiée à quelqu'un ou rangée dans un projet est visible et modifiable par tous, commentaires compris. Une assignation retirée ne compte plus.",
    "",
    "## Ce que fait une fonction",
    "",
    "Une fonction ne donne aucun droit. Elle sert à répartir les alertes et les rappels. Un compte peut avoir plusieurs fonctions, ou aucune.",
    "",
    ...functions,
    "",
    "## Matrice",
    "",
    "| Action | Porte sur | Qui |",
    "| --- | --- | --- |",
    ...rows,
    "",
    "## Lexique",
    "",
    "- **Relève de la fonction** : dit quelles personnes une fonction suit. Une personne archivée ne relève d'aucune fonction. Elle relève d'ACTION, LASER ou FORMAT GP quand elle n'est pas candidate et que son périmètre contient celui de la fonction : formations validées et non expirées, nominations actives et case « Formateur » (FORMAT GP), selon `reference_items.perimeters`. Elle relève de DIAMANT quand elle est dans le périmètre DIAMANT. TOPAZE et FORMAT suivent tout le monde, sans périmètre.",
    "- **Périmètre DIAMANT** : statut Candidat, ou une candidature ouverte, ou une date d'entrée de moins de `NEW_VOLUNTEER_MONTHS` mois (paramètre, 12 par défaut), ou un parrainage en cours comme filleul, commencé depuis moins que ce délai.",
    "- **Données sensibles** : naissance, adresse, personnes à prévenir, B3, autorisation parentale et documents. Elles ne se lisent que par `src/server/sensitive.ts`, qui journalise chaque consultation dans `access_logs`.",
    "",
  ].join("\n");
}
