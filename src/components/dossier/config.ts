import type { DossierDraft, DossierStep } from "@/lib/dossierSchema";
import { GUARDIAN_QUALITIES } from "@/lib/dossierForms";

/**
 * Declarative fields of the simple steps of the dossier form (identity,
 * contact, person to notify, legal guardian). The same list renders the step
 * and its summary on the review step. Lengths match the draft schema and the
 * PDF fields (docs/dossier.md).
 */

/** Under the address fields: where the suggestions come from (step 16, RGPD). */
export const ADDRESS_HINT =
  "Des adresses te sont proposées pendant la saisie : le texte tapé est alors transmis au service public Base Adresse Nationale.";

export type TextSection = "identity" | "contact" | "emergency" | "guardian";

interface BaseDef {
  section: TextSection;
  name: string;
  label: string;
  hint?: string;
  /** Shown as required (the rule itself lives in `submissionIssues`). */
  required?: boolean | ((draft: DossierDraft) => boolean);
  /** Folded behind the button of its step (`STEP_MORE`) until it is needed. */
  secondary?: boolean;
}

export interface InputDef extends BaseDef {
  kind: "text" | "email" | "tel" | "date" | "postal";
  autoComplete?: string;
  maxLength: number;
  /**
   * Address suggestions while typing (step 16): `address` fills number and
   * street, postal code, city and country; `postalCode` proposes the communes;
   * `city` proposes the postal codes. Free typing always stays possible.
   */
  assist?: "address" | "postalCode" | "city";
}

interface OptionsDef extends BaseDef {
  options: readonly { value: string; label: string }[];
}

/** Pill radios (short choice). */
export interface ChoiceDef extends OptionsDef {
  kind: "choice";
}

export type FieldDef = InputDef | ChoiceDef;

/** One sentence under the title of a step. */
export const STEP_INTRO: Partial<Record<DossierStep, string>> = {
  urgence: "La personne à appeler s'il t'arrive quelque chose en mission.",
  representant: "Ton parent ou tuteur signera aussi le dossier.",
  profil: "Rien n'est obligatoire ici.",
};

/** The button that unfolds the secondary fields of a step. */
export const STEP_MORE: Partial<Record<DossierStep, string>> = {
  identite: "Ajouter un autre nom ou prénom",
  coordonnees: "Ajouter un complément ou un contact professionnel",
  urgence: "Ajouter d'autres coordonnées",
};

const CIVILITIES = [
  { value: "MME", label: "Madame" },
  { value: "M", label: "Monsieur" },
] as const;

const bornInFrance = (draft: DossierDraft) => {
  const c = (draft.identity?.birthCountry ?? "").trim().toLowerCase();
  return c === "" || c === "france";
};

/** Secondary fields come last: they unfold under the others. */
export const STEP_FIELDS: Partial<Record<DossierStep, FieldDef[]>> = {
  identite: [
    {
      kind: "choice",
      section: "identity",
      name: "civility",
      label: "Civilité",
      options: CIVILITIES,
      required: true,
    },
    {
      kind: "text",
      section: "identity",
      name: "firstName",
      label: "Prénom",
      autoComplete: "given-name",
      maxLength: 50,
      required: true,
    },
    {
      kind: "text",
      section: "identity",
      name: "lastName",
      label: "Nom",
      autoComplete: "family-name",
      maxLength: 50,
      required: true,
    },
    {
      kind: "date",
      section: "identity",
      name: "birthDate",
      label: "Date de naissance",
      autoComplete: "bday",
      maxLength: 10,
      required: true,
    },
    {
      kind: "text",
      section: "identity",
      name: "birthCity",
      label: "Ville de naissance",
      maxLength: 60,
      required: true,
    },
    {
      kind: "text",
      section: "identity",
      name: "birthCountry",
      label: "Pays de naissance",
      hint: "Par exemple : France.",
      maxLength: 60,
      required: true,
    },
    {
      kind: "text",
      section: "identity",
      name: "birthDepartment",
      label: "Département de naissance",
      hint: "Par exemple : 78 ou Yvelines. Seulement si tu es né ou née en France.",
      maxLength: 60,
      required: bornInFrance,
    },
    {
      kind: "text",
      section: "identity",
      name: "birthName",
      label: "Nom de naissance",
      hint: "S'il est différent de ton nom.",
      maxLength: 50,
      secondary: true,
    },
    {
      kind: "text",
      section: "identity",
      name: "usageName",
      label: "Nom d'usage",
      maxLength: 50,
      secondary: true,
    },
    {
      kind: "text",
      section: "identity",
      name: "secondFirstName",
      label: "Second prénom",
      autoComplete: "additional-name",
      maxLength: 50,
      secondary: true,
    },
  ],
  coordonnees: [
    {
      kind: "tel",
      section: "contact",
      name: "phone",
      label: "Téléphone",
      autoComplete: "tel",
      maxLength: 20,
      required: true,
    },
    {
      kind: "email",
      section: "contact",
      name: "email",
      label: "E-mail",
      autoComplete: "email",
      maxLength: 120,
      required: true,
    },
    {
      kind: "text",
      section: "contact",
      name: "street",
      label: "Numéro et voie",
      hint: ADDRESS_HINT,
      autoComplete: "street-address",
      assist: "address",
      maxLength: 100,
      required: true,
    },
    {
      kind: "postal",
      section: "contact",
      name: "postalCode",
      label: "Code postal",
      autoComplete: "postal-code",
      assist: "postalCode",
      maxLength: 10,
      required: true,
    },
    {
      kind: "text",
      section: "contact",
      name: "city",
      label: "Ville",
      autoComplete: "address-level2",
      assist: "city",
      maxLength: 60,
      required: true,
    },
    {
      kind: "text",
      section: "contact",
      name: "country",
      label: "Pays de résidence",
      hint: "Par exemple : France.",
      autoComplete: "country-name",
      maxLength: 60,
      required: true,
    },
    {
      kind: "text",
      section: "contact",
      name: "addressComplement",
      label: "Complément d'adresse",
      hint: "Bâtiment, étage, lieu-dit…",
      autoComplete: "address-line2",
      maxLength: 100,
      secondary: true,
    },
    {
      kind: "tel",
      section: "contact",
      name: "proPhone",
      label: "Téléphone professionnel",
      maxLength: 20,
      secondary: true,
    },
    {
      kind: "email",
      section: "contact",
      name: "proEmail",
      label: "E-mail professionnel",
      maxLength: 120,
      secondary: true,
    },
  ],
  urgence: [
    {
      kind: "text",
      section: "emergency",
      name: "firstName",
      label: "Prénom",
      maxLength: 50,
      required: true,
    },
    {
      kind: "text",
      section: "emergency",
      name: "lastName",
      label: "Nom",
      maxLength: 50,
      required: true,
    },
    {
      kind: "text",
      section: "emergency",
      name: "relationship",
      label: "Lien de parenté",
      hint: "Par exemple : mère, conjoint, ami.",
      maxLength: 40,
      required: true,
    },
    {
      kind: "tel",
      section: "emergency",
      name: "phone1",
      label: "Téléphone",
      maxLength: 20,
      required: true,
    },
    {
      kind: "choice",
      section: "emergency",
      name: "civility",
      label: "Civilité",
      options: CIVILITIES,
      secondary: true,
    },
    {
      kind: "tel",
      section: "emergency",
      name: "phone2",
      label: "Autre téléphone",
      maxLength: 20,
      secondary: true,
    },
    {
      kind: "email",
      section: "emergency",
      name: "email",
      label: "E-mail",
      maxLength: 120,
      secondary: true,
    },
    {
      kind: "text",
      section: "emergency",
      name: "address",
      label: "Adresse",
      hint: ADDRESS_HINT,
      assist: "address",
      maxLength: 100,
      secondary: true,
    },
    {
      kind: "postal",
      section: "emergency",
      name: "postalCode",
      label: "Code postal",
      assist: "postalCode",
      maxLength: 10,
      secondary: true,
    },
    {
      kind: "text",
      section: "emergency",
      name: "city",
      label: "Ville",
      assist: "city",
      maxLength: 60,
      secondary: true,
    },
    {
      kind: "text",
      section: "emergency",
      name: "country",
      label: "Pays",
      maxLength: 60,
      secondary: true,
    },
  ],
  representant: [
    {
      kind: "choice",
      section: "guardian",
      name: "quality",
      label: "Cette personne est",
      options: GUARDIAN_QUALITIES.map((q) => ({ value: q, label: q })),
      required: true,
    },
    {
      kind: "text",
      section: "guardian",
      name: "firstName",
      label: "Prénom",
      maxLength: 50,
      required: true,
    },
    {
      kind: "text",
      section: "guardian",
      name: "lastName",
      label: "Nom",
      maxLength: 50,
      required: true,
    },
    {
      kind: "tel",
      section: "guardian",
      name: "phone",
      label: "Téléphone",
      maxLength: 20,
      required: true,
    },
    {
      kind: "email",
      section: "guardian",
      name: "email",
      label: "E-mail",
      hint: "Le sien, pas le tien. Il y recevra les documents signés.",
      maxLength: 120,
      required: true,
    },
  ],
};

export function fieldValue(draft: DossierDraft, def: Pick<FieldDef, "section" | "name">): string {
  const section = draft[def.section] as Record<string, unknown> | undefined;
  const value = section?.[def.name];
  return typeof value === "string" ? value : "";
}

export function isRequired(def: FieldDef, draft: DossierDraft): boolean {
  return typeof def.required === "function" ? def.required(draft) : Boolean(def.required);
}

/** Id of the control of a field: stable, used by the labels and the e2e tests. */
export const fieldId = (section: string, name: string) => `dossier-${section}-${name}`;

/** Display text of a field value (date as JJ/MM/AAAA, choices by label). */
export function displayValue(def: FieldDef, value: string): string {
  if (value.trim() === "") return "";
  if (def.kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-");
    return `${d ?? ""}/${m ?? ""}/${y ?? ""}`;
  }
  if (def.kind === "choice") {
    return def.options.find((o) => o.value === value)?.label ?? value;
  }
  return value;
}
