import { z } from "zod";
import { DEFAULT_GAIA_CHECKLIST, parseGaiaChecklist, type GaiaChecklistItem } from "@/lib/gaia";
import { DEFAULT_DIPLOMA_CATALOG, linesToCatalog } from "@/lib/diplomas";
import { DEFAULT_INDICATORS, linesToIndicators } from "@/lib/indicators";
import { DEFAULT_SETTINGS } from "./settings";

/**
 * Parameters of the UL (step 14, /admin/parametres): every `Setting`
 * of the previous steps, grouped by theme, with a clear label, a help, its
 * default and its validation. The automation settings (digest, Urgence,
 * greetings, alert rules) keep their own screen, /admin/reglages.
 */

export const PARAMETER_THEMES = [
  "identite",
  "delais",
  "emails",
  "dossier",
  "gaia",
  "tableau",
] as const;
export type ParameterTheme = (typeof PARAMETER_THEMES)[number];

export const PARAMETER_THEME_LABELS: Record<ParameterTheme, string> = {
  identite: "Identité de l'unité locale",
  delais: "Délais et conservation",
  emails: "Textes",
  dossier: "Dossier en ligne",
  gaia: "Gaia",
  tableau: "Chiffres",
};

export type ParameterKind =
  "int" | "text" | "longtext" | "enum" | "gaia" | "diplomas" | "indicators";

export interface ParameterDef {
  key: string;
  theme: ParameterTheme;
  label: string;
  help: string;
  kind: ParameterKind;
  /** Shown as « par défaut : … ». */
  defaultLabel: string;
  min?: number;
  max?: number;
  options?: readonly { value: string; label: string }[];
}

export const PARAMETERS: readonly ParameterDef[] = [
  {
    key: "UL_NAME",
    theme: "identite",
    label: "Nom de l'unité locale",
    help: "« Structure de rattachement » des dossiers et signature des e-mails.",
    kind: "text",
    defaultLabel: "Unité locale de Versailles",
  },
  {
    key: "UL_CITY",
    theme: "identite",
    label: "Ville",
    help: "« Fait à » de la charte du bénévolat.",
    kind: "text",
    defaultLabel: "Versailles",
  },
  {
    key: "UL_CONTACT_EMAIL",
    theme: "identite",
    label: "Adresse de l'équipe",
    help: "Contact affiché sur la page de confidentialité (droits des personnes).",
    kind: "text",
    defaultLabel: "aucune",
  },
  {
    key: "ALERT_DAYS_BEFORE_EXPIRY",
    theme: "delais",
    label: "Alerte avant échéance (jours)",
    help: "Une formation qui expire dans ce délai est « proche » (« À corriger », rappels, Compétences).",
    kind: "int",
    min: 1,
    max: 365,
    defaultLabel: String(DEFAULT_SETTINGS.alertDays),
  },
  {
    key: "NEW_VOLUNTEER_MONTHS",
    theme: "delais",
    label: "Nouveau bénévole (mois)",
    help: "En dessous de cette ancienneté, le bénévole relève de DIAMANT.",
    kind: "int",
    min: 1,
    max: 60,
    defaultLabel: String(DEFAULT_SETTINGS.newVolunteerMonths),
  },
  {
    key: "CANDIDACY_FOLLOW_UP_DAYS",
    theme: "delais",
    label: "Relance d'un candidat (jours)",
    help: "Délai de relance proposé après un passage d'étape.",
    kind: "int",
    min: 1,
    max: 90,
    defaultLabel: String(DEFAULT_SETTINGS.candidacyFollowUpDays),
  },
  {
    key: "CALL_BACK_MONTHS",
    theme: "delais",
    label: "À relancer après (mois)",
    help: "Sans mission ni point depuis ce délai, un bénévole est « à relancer » dans Suivi.",
    kind: "int",
    min: 1,
    max: 24,
    defaultLabel: String(DEFAULT_SETTINGS.callBackMonths),
  },
  {
    key: "DOSSIER_LINK_DAYS",
    theme: "delais",
    label: "Validité d'un lien de dossier (jours)",
    help: "Au-delà, le candidat doit recevoir un nouveau lien.",
    kind: "int",
    min: 1,
    max: 60,
    defaultLabel: "7",
  },
  {
    key: "RETENTION_YEARS_AFTER_LEAVE",
    theme: "delais",
    label: "Conservation après le départ (années)",
    help: "Date de purge = départ + cette durée (RGPD). S'applique aux départs enregistrés ensuite.",
    kind: "int",
    min: 1,
    max: 30,
    defaultLabel: String(DEFAULT_SETTINGS.retentionYears),
  },
  {
    key: "ABANDONED_RETENTION_MONTHS",
    theme: "delais",
    label: "Conservation d'une candidature abandonnée (mois)",
    help: "Ensuite, le candidat jamais devenu bénévole est proposé à la purge.",
    kind: "int",
    min: 1,
    max: 120,
    defaultLabel: "12",
  },
  {
    key: "PURGE_MODE",
    theme: "delais",
    label: "Mode de purge",
    help: "Manuel : la tâche quotidienne liste, un responsable valide. Automatique : elle purge seule.",
    kind: "enum",
    options: [
      { value: "MANUAL", label: "Manuel (validation par un responsable)" },
      { value: "AUTOMATIC", label: "Automatique" },
    ],
    defaultLabel: "Manuel",
  },
  {
    key: "SENSITIVE_ERASURE",
    theme: "delais",
    label: "Effacer l'adresse, la naissance et les personnes à prévenir à l'ajout du NIVOL",
    help: "Ne l'active qu'après l'avis du délégué à la protection des données. L'effacement est définitif.",
    kind: "enum",
    // OFF first: the select shows it when nothing valid is stored.
    options: [
      { value: "OFF", label: "Désactivé" },
      { value: "ON", label: "Activé" },
    ],
    defaultLabel: "Désactivé",
  },
  {
    key: "FINAL_MAIL_TEXT",
    theme: "emails",
    label: "E-mail des documents signés",
    help: "Variables : {prenom}, {pieces}, {ul}.",
    kind: "longtext",
    defaultLabel: "texte d'origine",
  },
  {
    key: "RGPD_NOTICE",
    theme: "emails",
    label: "Information sur le traitement des données",
    help: "Affichée dans le dossier en ligne et sur la page /confidentialite. À faire valider par le DPO.",
    kind: "longtext",
    defaultLabel: "brouillon d'origine",
  },
  {
    key: "DECLARED_DIPLOMA_CATALOG",
    theme: "dossier",
    label: "Diplômes déclarés dans les anciens dossiers",
    help: "Le dossier en ligne ne demande plus les diplômes. Cette liste sert encore à reconnaître ceux d'un ancien dossier. Une ligne par diplôme : « code | libellé | groupe | code du référentiel ». Même code que le référentiel = même chose ; le dernier champ propose d'ouvrir la qualification « à vérifier dans Pegass ».",
    kind: "diplomas",
    defaultLabel: `${String(DEFAULT_DIPLOMA_CATALOG.length)} diplômes (PSC, GQS, PSE1, PSE2…)`,
  },
  {
    key: "GAIA_CHECKLIST",
    theme: "gaia",
    label: "Liste à cocher de la création dans Gaia",
    help: "Une ligne par étape : « clé | libellé », ajouter « | adhésion » si l'étape ne vaut que pour une demande d'adhésion déjà déposée.",
    kind: "gaia",
    defaultLabel: DEFAULT_GAIA_CHECKLIST.map((i) => i.label).join(", "),
  },
  {
    key: "DASHBOARD_INDICATORS",
    theme: "tableau",
    label: "Indicateurs des effectifs opérationnels",
    help: "Une ligne par indicateur : « CLÉ | libellé | valide ou inscription | codes requis (un suffit) | codes exclus | dont X=CODES ». « valide » : bénévole actif avec une formation valide ; « inscription » : inscrit à une date non terminée. Le premier est le chiffre mis en avant.",
    kind: "indicators",
    defaultLabel: DEFAULT_INDICATORS.map((i) => i.label).join(", "),
  },
];

export function parameterDef(key: string): ParameterDef | undefined {
  return PARAMETERS.find((p) => p.key === key);
}

/** The Gaia list as editable lines. */
export function gaiaToLines(items: readonly GaiaChecklistItem[]): string {
  return items
    .map((i) => `${i.key} | ${i.label}${i.onlyIfAdhesion ? " | adhésion" : ""}`)
    .join("\n");
}

/** Parses the text typed for a parameter into its stored value. */
export function parseParameter(
  def: ParameterDef,
  raw: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  switch (def.kind) {
    case "int": {
      const parsed = z.coerce
        .number()
        .int()
        .min(def.min ?? 0)
        .max(def.max ?? 10_000)
        .safeParse(raw.trim());
      return parsed.success
        ? { ok: true, value: parsed.data }
        : {
            ok: false,
            error: `Un nombre entier entre ${String(def.min ?? 0)} et ${String(def.max ?? 10_000)}.`,
          };
    }
    case "text": {
      const value = raw.trim();
      if (def.key === "UL_CONTACT_EMAIL") {
        if (value === "") return { ok: true, value: "" };
        return z.email().safeParse(value).success
          ? { ok: true, value }
          : { ok: false, error: "Adresse e-mail invalide." };
      }
      return value.length >= 2 && value.length <= 200
        ? { ok: true, value }
        : { ok: false, error: "Entre 2 et 200 caractères." };
    }
    case "longtext": {
      const value = raw.trim();
      return value.length >= 20 && value.length <= 8000
        ? { ok: true, value }
        : { ok: false, error: "Entre 20 et 8 000 caractères." };
    }
    case "enum":
      return def.options?.some((o) => o.value === raw)
        ? { ok: true, value: raw }
        : { ok: false, error: "Choisis une valeur." };
    case "diplomas":
      return linesToCatalog(raw);
    case "indicators":
      return linesToIndicators(raw);
    case "gaia": {
      const items = raw
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [key = "", label = "", flag = ""] = line.split("|").map((p) => p.trim());
          return { key, label, ...(/^adh/i.test(flag) ? { onlyIfAdhesion: true } : {}) };
        });
      const valid = parseGaiaChecklist(items);
      if (items.length === 0 || valid.length !== items.length || valid === DEFAULT_GAIA_CHECKLIST) {
        return {
          ok: false,
          error: "Chaque ligne : « clé | libellé » (clé sans espace ni accent).",
        };
      }
      if (new Set(items.map((i) => i.key)).size !== items.length) {
        return { ok: false, error: "Deux étapes ont la même clé." };
      }
      return { ok: true, value: items };
    }
  }
}
