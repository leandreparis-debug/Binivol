/**
 * Translation of database errors into business errors with a French message.
 * Repositories wrap their writes with `translateDbError` so callers never see
 * a raw constraint name.
 */

export type DomainErrorCode =
  | "RATE_LIMITED"
  | "NIVOL_TAKEN"
  | "NIVOL_INVALID"
  | "NIVOL_REQUIRED"
  | "LEFT_DATE_REQUIRED"
  | "CANDIDACY_ALREADY_OPEN"
  | "CANDIDACY_STAGE_MISMATCH"
  | "TRAINING_WISH_ALREADY_OPEN"
  | "SELF_MENTORSHIP"
  | "APPOINTMENT_NOT_A_FUNCTION"
  | "EMAIL_TAKEN"
  | "INVALID_DATA"
  | "LAST_ACTIVE_ACCOUNT"
  | "SELF_DEACTIVATION"
  | "INVALID_EMAIL"
  | "INVALID_USERNAME"
  | "USERNAME_TAKEN"
  | "ACCOUNT_INACTIVE"
  | "INVALID_LINK"
  | "WEAK_PASSWORD"
  | "ACCOUNT_NOT_FOUND"
  | "DEMO_LOGIN_DISABLED"
  | "SIGN_IN_DENIED"
  | "IMPORT_BUSY"
  | "FILE_INVALID"
  | "FILE_TOO_LARGE"
  | "FILE_MISSING"
  | "STORAGE_UNAVAILABLE"
  | "TRANSITION_REFUSED"
  | "STALE_CANDIDACY"
  | "DUPLICATE_PERSON"
  | "MENTOR_INVALID"
  | "IMPORT_DISABLED"
  | "DOSSIER_SESSION_EXPIRED"
  | "DOSSIER_SENT"
  | "TEMPLATE_MODIFIED"
  | "SIGNATURE_INVALID"
  | "SIGNATURE_STATE"
  /** An age typed again crosses 18 years: the same form, sent with « confirmed », is accepted. */
  | "MINORITY_TO_CONFIRM"
  | "LAST_PROJECT_OWNER"
  | "WRITE_CONFLICT"
  | "NOT_FOUND";

/** A rule of the domain was broken. `message` is safe to show to users. */
export class DomainError extends Error {
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DomainError";
    this.code = code;
  }
}

interface Rule {
  code: DomainErrorCode;
  message: string;
}

/** Constraint (or unique index) name → business rule. */
export const CONSTRAINT_RULES: Record<string, Rule> = {
  persons_nivol_key: {
    code: "NIVOL_TAKEN",
    message: "Ce NIVOL est déjà attribué à une autre personne.",
  },
  persons_nivol_format: {
    code: "NIVOL_INVALID",
    message: "Le NIVOL doit comporter 11 chiffres suivis d'une lettre (ex. 00012345678A).",
  },
  persons_nivol_required: {
    code: "NIVOL_REQUIRED",
    message: "Un NIVOL est obligatoire pour ce statut.",
  },
  persons_left_requires_date: {
    code: "LEFT_DATE_REQUIRED",
    message: "La date de départ est obligatoire pour une personne partie.",
  },
  candidacies_one_open: {
    code: "CANDIDACY_ALREADY_OPEN",
    message: "Cette personne a déjà une candidature en cours.",
  },
  candidacies_abandon_reason: {
    code: "INVALID_DATA",
    message: "Le motif d'abandon est obligatoire.",
  },
  candidacies_closed_matches_stage: {
    code: "CANDIDACY_STAGE_MISMATCH",
    message: "Une candidature est close si et seulement si elle est intégrée ou abandonnée.",
  },
  training_wishes_one_open: {
    code: "TRAINING_WISH_ALREADY_OPEN",
    message: "Une demande est déjà ouverte pour cette formation.",
  },
  mentorships_not_self: {
    code: "SELF_MENTORSHIP",
    message: "Une personne ne peut pas être sa propre marraine ou son propre parrain.",
  },
  appointments_reference_is_function: {
    code: "APPOINTMENT_NOT_A_FUNCTION",
    message: "Une nomination doit porter sur une fonction du référentiel.",
  },
  users_email_key: {
    code: "EMAIL_TAKEN",
    message: "Un compte existe déjà avec cette adresse e-mail.",
  },
  users_username_key: {
    code: "USERNAME_TAKEN",
    message: "Cet identifiant est déjà utilisé. Choisis-en un autre.",
  },
};

/** Unique fields reported by Prisma (model + fields) → constraint name. */
const UNIQUE_FIELDS: Record<string, string> = {
  "Person:nivol": "persons_nivol_key",
  "User:email": "users_email_key",
  "User:username": "users_username_key",
  "Candidacy:person_id": "candidacies_one_open",
  "Candidacy:personId": "candidacies_one_open",
  "TrainingWish:person_id,reference_id": "training_wishes_one_open",
  "TrainingWish:personId,referenceId": "training_wishes_one_open",
};

/** Collects every string found in an error, its `meta` and its causes. */
function collectStrings(value: unknown, out: string[], depth = 0): void {
  if (depth > 6 || value === null || value === undefined) return;
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1);
    return;
  }
  if (typeof value === "object") {
    if (value instanceof Error) {
      out.push(value.message);
      collectStrings((value as { cause?: unknown }).cause, out, depth + 1);
    }
    for (const item of Object.values(value)) collectStrings(item, out, depth + 1);
  }
}

/** Extracts `model:fields` from a Prisma unique-constraint error, if any. */
function uniqueTarget(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const meta = (error as { meta?: Record<string, unknown> }).meta;
  if (!meta) return null;
  const model = typeof meta.modelName === "string" ? meta.modelName : "";
  const adapterError = meta.driverAdapterError as
    { cause?: { constraint?: { fields?: unknown } } } | undefined;
  const adapterCause = adapterError?.cause;
  const fields = adapterCause?.constraint?.fields ?? meta.target;
  if (!Array.isArray(fields)) return null;
  const names = fields
    .filter((f): f is string => typeof f === "string")
    .map((f) => f.replaceAll('"', ""));
  return `${model}:${names.join(",")}`;
}

/**
 * Finds the business rule behind a database error: by constraint name in the
 * error text, or by the model and fields of a unique violation.
 */
export function findConstraintRule(error: unknown): Rule | null {
  const target = uniqueTarget(error);
  if (target) {
    const name = UNIQUE_FIELDS[target];
    if (name) return CONSTRAINT_RULES[name] ?? null;
  }
  const texts: string[] = [];
  collectStrings(error, texts);
  const haystack = texts.join("\n");
  for (const [name, rule] of Object.entries(CONSTRAINT_RULES)) {
    if (haystack.includes(name)) return rule;
  }
  return null;
}

/**
 * Returns a `DomainError` when `error` violates a known constraint, the
 * original error otherwise. Meant for `catch (e) { throw translateDbError(e) }`.
 */
export function translateDbError(error: unknown): unknown {
  if (error instanceof DomainError) return error;
  const rule = findConstraintRule(error);
  return rule ? new DomainError(rule.code, rule.message, { cause: error }) : error;
}

/** Prisma's write conflict, and Postgres's deadlock when a raw query meets it. */
const WRITE_CONFLICT_CODES: ReadonlySet<unknown> = new Set(["P2034", "40P01"]);
/** Prisma: no transaction in time, or it lasted too long. An import holds its locks to the end. */
const TRANSACTION_TIMEOUT_CODES: ReadonlySet<unknown> = new Set(["P2028"]);

/** Looks at the codes of an error, its `meta` and its causes, never at its text. */
function hasCode(value: unknown, codes: ReadonlySet<unknown>, depth = 0): boolean {
  if (depth > 6 || typeof value !== "object" || value === null) return false;
  const { code, originalCode, cause } = value as Record<string, unknown>;
  return (
    codes.has(code) ||
    codes.has(originalCode) ||
    hasCode(cause, codes, depth + 1) ||
    Object.values(value).some((v) => hasCode(v, codes, depth + 1))
  );
}

/**
 * Two people were changing the same page and the database stopped one of them:
 * a `DomainError` that says to start again; or to wait, when no transaction could
 * be had in time. The original error otherwise.
 */
export function translateWriteConflict(error: unknown): unknown {
  if (error instanceof DomainError) return error;
  if (hasCode(error, WRITE_CONFLICT_CODES)) {
    return new DomainError("WRITE_CONFLICT", "Quelqu'un modifiait la même fiche. Recommence.", {
      cause: error,
    });
  }
  if (hasCode(error, TRANSACTION_TIMEOUT_CODES)) {
    return new DomainError(
      "IMPORT_BUSY",
      "Un import est peut-être en cours. Réessaie dans un instant.",
      { cause: error },
    );
  }
  return error;
}

/**
 * Class and code of an error, for a log or the output of a command. Never its
 * message, which may quote a value.
 */
export function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return "erreur inconnue";
  const { code } = error as { code?: unknown };
  return typeof code === "string" ? `${error.name} ${code}` : error.name;
}

/** The stack frames of an error: where it happened, without the message that opens its stack. */
export function errorFrames(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  const { message, stack = "" } = error;
  const start = stack.indexOf(message);
  if (start < 0) return [];
  return stack
    .slice(start + message.length)
    .split("\n")
    .filter((line) => /^\s+at /.test(line));
}
