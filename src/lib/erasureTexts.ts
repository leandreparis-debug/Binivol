import type { AttestationState } from "@/server/dossier/signing";
import type { OverdueErasure } from "@/server/erasure";
import { announcedParts, type ErasedParts, type ErasureAnnouncement } from "./candidacyForms";
import { formatLongDate } from "./dates";

/**
 * What the screens say of the erasure of the address, the birth and the people to
 * notify (ADR-084, ADR-093): before, after, and while it waits. Never a value, nor the day of the 18 years.
 * Pure and client-safe.
 */

/** What adding the NIVOL does to what is held today. */
export interface PlannedErasure {
  announced: ErasureAnnouncement;
  /** A minor: her birth and the people to notify stay until she is 18. */
  keepsBirth: boolean;
}

/** When they were erased; null when they never were. */
export interface ErasedDates {
  address: Date | null;
  birth: Date | null;
  contacts: Date | null;
}

const PARTS = ["address", "birth", "contacts"] as const;
/** « l'adresse, la naissance et les personnes à prévenir », with the words given for each. */
function enumerate(
  parts: ErasedParts,
  words: Record<(typeof PARTS)[number], string>,
): { text: string; plural: boolean } {
  const named = PARTS.filter((p) => parts[p]).map((p) => words[p]);
  const last = named.pop() ?? "";
  return {
    text: named.length > 0 ? `${named.join(", ")} et ${last}` : last,
    plural: named.length > 0 || parts.contacts,
  };
}
const THE = { address: "l'adresse", birth: "la naissance", contacts: "les personnes à prévenir" };
const OF_THE = {
  address: "de l'adresse",
  birth: "de la naissance",
  contacts: "des personnes à prévenir",
};
const BARE = { address: "adresse", birth: "naissance", contacts: "personnes à prévenir" };
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** « Adresse et naissance », to start a sentence. */
export const namedParts = (parts: ErasedParts): string => capitalised(enumerate(parts, BARE).text);

const UNREADABLE =
  "Une date de naissance est illisible, sur la fiche ou dans un dossier. Rien ne sera effacé tant qu'elle n'est pas corrigée.";
const BIRTH_UNKNOWN =
  "Sa date de naissance est inconnue, et un parent a signé ou donné son autorisation. Rien ne sera effacé tant qu'elle n'est pas saisie.";
const BIRTH_KEPT =
  "Sa naissance et ses personnes à prévenir sont gardées jusqu'à ses 18 ans, puis effacées.";

/** Before « Ajouter et effacer ». Null: nothing to say (setting OFF, or nothing held). */
export function finalizeNotice(
  { announced, keepsBirth }: PlannedErasure,
  firstName: string,
): { erases: boolean; lines: string[] } | null {
  if (announced === "UNREADABLE") return { erases: false, lines: [UNREADABLE] };
  if (announced === "BIRTH_UNKNOWN") return { erases: false, lines: [BIRTH_UNKNOWN] };
  const kept = keepsBirth ? [BIRTH_KEPT] : [];
  const parts = announcedParts(announced);
  if (!parts || announced === "NONE") return keepsBirth ? { erases: false, lines: kept } : null;
  const { text, plural } = enumerate(parts, THE);
  return {
    erases: true,
    lines: [
      `Pour ${firstName}, ${text} ${plural ? "seront effacées" : "sera effacée"} pour de bon.`,
      ...(parts.contacts
        ? [
            "Vérifie d'abord que les personnes à prévenir sont dans Gaia : Binivole ne les aura plus.",
          ]
        : []),
      ...kept,
      "On ne peut pas revenir en arrière. Même si tu annules la clôture, il faudra tout ressaisir.",
      "Rien d'autre n'est effacé : les PDF signés restent tels quels, le jour du B3 et l'autorisation parentale aussi.",
    ],
  };
}

/** On the sensitive card, while an application is open. */
export function beforeErasure({ announced, keepsBirth }: PlannedErasure): string | null {
  if (announced === "UNREADABLE") return UNREADABLE;
  if (announced === "BIRTH_UNKNOWN") return BIRTH_UNKNOWN;
  const at = "à l'ajout du NIVOL";
  const serves = "à créer le compte Gaia.";
  if (announced === "NONE")
    return keepsBirth
      ? `La naissance sert ${serves} Elle sera effacée à ses 18 ans, avec les personnes à prévenir.`
      : null;
  if (keepsBirth)
    return `L'adresse et la naissance servent ${serves} L'adresse sera effacée ${at}, la naissance et les personnes à prévenir à ses 18 ans.`;
  const { text, plural } = enumerate(announcedParts(announced) ?? NOTHING, THE);
  return plural
    ? `${capitalised(text)} servent ${serves} Elles seront effacées ${at}.`
    : `${capitalised(text)} sert ${serves} Elle sera effacée ${at}.`;
}
const NOTHING: ErasedParts = { address: false, birth: false, contacts: false };

/** « Adresse et naissance effacées le 2 janvier 2027. » Null: nothing was erased. */
export function erasedOn(dates: ErasedDates): string | null {
  const dayOf = (p: (typeof PARTS)[number]) => dates[p] && formatLongDate(dates[p]);
  const days = new Set(PARTS.flatMap((p) => dayOf(p) ?? []));
  const lines = [...days].map((day) => {
    const on = (p: (typeof PARTS)[number]) => dayOf(p) === day;
    const parts = { address: on("address"), birth: on("birth"), contacts: on("contacts") };
    const { text, plural } = enumerate(parts, BARE);
    return `${capitalised(text)} ${plural ? "effacées" : "effacée"} le ${day}.`;
  });
  return lines.join(" ") || null;
}

/** In « Annuler la clôture »: what does not come back. */
export function undoNotice({ address, birth, contacts }: ErasedDates): string | null {
  const again = toTypeAgain(address, birth);
  if (!contacts) return again;
  const gone = `Ses personnes à prévenir sont effacées${again ? " aussi" : ""}. Elles ne sont pas nécessaires pour recommencer.`;
  return again ? `${again} ${gone}` : gone;
}

function toTypeAgain(address: Date | null, birth: Date | null): string | null {
  if (address && birth)
    return "Son adresse et sa naissance sont effacées. Tu devras les ressaisir avant de recommencer.";
  if (birth) return "Sa naissance est effacée. Tu devras la ressaisir avant de recommencer.";
  return address ? "Son adresse est effacée. Tu pourras la ressaisir." : null;
}

/** Why an erasure waits, and what to do about it. Null: nothing to say. */
export function waitNotice(
  { reason, unreadableDraft, ...parts }: OverdueErasure,
  { attestation, canUndo }: { attestation: AttestationState; canUndo: boolean },
): { text: string; wayOut: string | null } | null {
  const erasure = `L'effacement ${enumerate(parts, OF_THE).text}`;
  const orUndo = canUndo ? " Ou annule la clôture, puis ressaisis sa naissance." : "";
  switch (reason) {
    case "OFF":
    case "NO_NIVOL":
      return null;
    case "READY":
      return { text: `${erasure} se fera au prochain passage quotidien.`, wayOut: null };
    case "LATE":
      return {
        text: `${erasure} n'a pas encore eu lieu.`,
        wayOut: "Il est retenté chaque jour. Si ce message reste, préviens l'administrateur.",
      };
    case "OPEN_CANDIDACY":
      return {
        text: `${erasure} attend la fin de la candidature.`,
        wayOut: "Termine ou abandonne la candidature en cours.",
      };
    case "DOSSIER_IN_PROGRESS":
      return {
        text: `${erasure} attend la fin du dossier en cours.`,
        wayOut:
          "Fais-le signer puis contresigne-le. S'il est envoyé mais signé par personne, utilise « Classer ce dossier ». S'il n'est pas envoyé, révoque son lien.",
      };
    case "ATTESTATION":
      return {
        text: `${erasure} attend l'attestation.`,
        wayOut: "Utilise « Compléter l'attestation ».",
      };
    case "ATTESTATION_FILE":
      return {
        text: `${erasure} attend l'attestation : son fichier n'a pas pu être relu.`,
        wayOut:
          attestation === "pending"
            ? "Réessaie plus tard. Si le message reste, utilise « Compléter l'attestation » pour la refaire."
            : "Réessaie plus tard. Si le message reste, préviens l'administrateur. Dépose aussi l'attestation dans Documents si tu en as une copie.",
      };
    case "ATTESTATION_BIRTH":
      return {
        text: `${erasure} attend une attestation avec sa date de naissance : le dossier signé n'en a pas.`,
        wayOut:
          (attestation === "done"
            ? "Archive l'attestation actuelle, puis dépose dans Documents un certificat d'aptitude avec sa date de naissance."
            : "Dépose dans Documents un certificat d'aptitude avec son NIVOL et sa date de naissance.") +
          orUndo,
      };
    case "BIRTH_UNKNOWN":
      return {
        text: `${erasure} attend : sa date de naissance est inconnue, et un parent a signé ou donné son autorisation.`,
        wayOut: `Ajoute-la dans le classeur, puis importe-le.${orUndo}`,
      };
    case "UNREADABLE":
      return unreadableDraft
        ? {
            text: `${erasure} attend : un brouillon de dossier est illisible.`,
            wayOut:
              "Ouvre-le avec « Remplir sur place » et corrige la date de naissance. L'effacement reprend quand ce mode se ferme.",
          }
        : {
            text: `${erasure} attend : une date de naissance est illisible, sur la fiche ou dans un dossier.`,
            wayOut: `Corrige-la dans le classeur, puis importe-le.${orUndo} Si elle est dans un dossier signé, préviens l'administrateur.`,
          };
  }
}
