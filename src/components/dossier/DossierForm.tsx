"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CircleCheck, RotateCw, Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { EnclosureLinks } from "@/components/signature/DocumentLink";
import { cn } from "@/lib/cn";
import type { DossierAttachmentKind } from "@/lib/dossierForms";
import {
  dossierAge,
  DOSSIER_STEP_LABELS,
  isUnanswered,
  numberedSteps,
  submissionIssues,
  visibleSteps,
  type DossierDraft,
  type DossierIssue,
  type DossierStep,
} from "@/lib/dossierSchema";
import type { AddressQueryKind, AddressSuggestion } from "@/lib/geo";
import type { ActionResult } from "@/server/actions/defineAction";
import type { SuggestAddress } from "./AddressCombobox";
import type { DossierFormView, DossierSubmitResult } from "@/server/services/dossierForm";
import { STEP_FIELDS, STEP_INTRO, type TextSection } from "./config";
import { AttachmentField, type AttachmentView } from "./fields";
import { FieldsStep, HomeStep, ProfileStep, ReviewStep, type Uploads } from "./steps";

/** The Server Actions behind the form: public (`/dossier`) or on-site. */
export interface DossierFormActions {
  save: (input: {
    personId?: string;
    submissionId: string;
    data: DossierDraft;
  }) => Promise<ActionResult<{ savedAt: string }>>;
  addAttachment: (form: FormData) => Promise<ActionResult<AttachmentView>>;
  removeAttachment: (input: {
    personId?: string;
    submissionId: string;
    attachmentId: string;
  }) => Promise<ActionResult<null>>;
  submit: (input: {
    personId?: string;
    submissionId: string;
    data: DossierDraft;
  }) => Promise<ActionResult<DossierSubmitResult>>;
  /**
   * On-site mode only: address suggestions through `dossier.manage`. The
   * candidate's own device asks the route `/dossier/adresse` instead.
   */
  suggestAddress?: (input: {
    personId: string;
    kind: AddressQueryKind;
    q: string;
  }) => Promise<ActionResult<AddressSuggestion[]>>;
}

export interface DossierFormProps {
  view: DossierFormView;
  actions: DossierFormActions;
  /** On-site mode: the person (the actions check `dossier.manage` on her). */
  personId?: string;
  /** On-site mode: where « Rendre l'appareil au responsable » leads. */
  exitHref?: string;
}

type SaveState =
  | { status: "saved"; at: string }
  | { status: "saving" }
  | { status: "error"; message: string; retry: boolean }
  | { status: "expired"; message: string };

const timeFormatter = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
});

const OFFLINE = "Connexion perdue : tes réponses seront enregistrées dès le retour du réseau.";
const UNREACHABLE = "Enregistrement impossible pour le moment.";
/** A page older than the server (new version put online) can only be reloaded. */
const RELOAD =
  "Enregistrement toujours impossible. Copie tes dernières réponses, puis recharge la page.";
/** Failures in a row, with a network, before `RELOAD`. */
const MANY_FAILURES = 3;
const NOT_SENT = "Ton dossier n'est pas envoyé. Vérifie ta connexion et réessaie.";
/** Between two tries, as long as something is not saved. */
const RETRY_MS = 10_000;

/** « Il manque 2 réponses. Tu pourras y revenir. » */
function flagText(missing: number, wrong: number): string {
  const count = (n: number) => `${String(n)} réponse${n > 1 ? "s" : ""}`;
  return [
    missing > 0 && `Il manque ${count(missing)}.`,
    wrong > 0 && `${count(wrong)} à corriger.`,
    "Tu pourras y revenir.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * The volunteer dossier, step by step, phone first. Every change is saved a
 * second later (and on each step change); the candidate can stop and resume
 * with the same link until submission. The rules of a complete dossier are
 * the server's (`submissionIssues`), shown here as the candidate goes.
 */
export function DossierForm({ view, actions, personId, exitHref }: DossierFormProps) {
  const router = useRouter();
  const today = useMemo(() => new Date(`${view.today}T00:00:00Z`), [view.today]);
  const { submissionId } = view;
  const scope = useMemo(
    () => ({ submissionId, ...(personId ? { personId } : {}) }),
    [submissionId, personId],
  );
  const [draft, setDraft] = useState<DossierDraft>(view.data);
  const [attachments, setAttachments] = useState<AttachmentView[]>(view.attachments);
  const [uploads, setUploads] = useState<Uploads>({});
  const [step, setStep] = useState<DossierStep>("accueil");
  const [attempted, setAttempted] = useState<ReadonlySet<DossierStep>>(new Set());
  const [save, setSave] = useState<SaveState>({ status: "saved", at: view.savedAt });
  const [serverIssues, setServerIssues] = useState<DossierIssue[] | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const steps = visibleSteps(draft, today);
  const numbered = numberedSteps(draft, today);
  // The parent step disappears once the candidate is an adult.
  const current = steps.includes(step) ? step : "profil";
  const index = steps.indexOf(current);
  const number = numbered.indexOf(current) + 1;
  const age = dossierAge(draft, today);
  const clientIssues = useMemo(
    () => submissionIssues(draft, { day: today, attachmentKinds: attachments.map((a) => a.kind) }),
    [draft, today, attachments],
  );
  const issues = serverIssues ?? clientIssues;
  const stepIssues = issues.filter((i) => i.step === current);
  // A draft already worked on resumes at its first incomplete step.
  const started = [
    draft.identity?.birthDate,
    draft.contact?.street,
    draft.crf,
    draft.emergency,
    draft.profile,
    draft.guardian,
  ].some(Boolean);
  const resumeStep = numbered.find((s) => clientIssues.some((i) => i.step === s)) ?? "relecture";
  // Its errors are shown: « Continuer » was pressed once, or the review led here.
  const flagged = number > 0 && attempted.has(current) && stepIssues.length > 0;
  const missing = stepIssues.filter((i) => isUnanswered(draft, i)).length;
  const errorOf = (field: string) =>
    attempted.has(current) ? stepIssues.find((i) => i.field === field)?.message : undefined;

  // --- Autosave -----------------------------------------------------------
  const draftRef = useRef(draft);
  const dirty = useRef(false);
  const expired = useRef(false);
  /** Sent by this page, without an answer: maybe received. */
  const maybeSent = useRef(false);
  const failures = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);

  /** `savedAt` of the last known save: a page made before it never replaces the answers. */
  const lastSaved = useRef(view.savedAt);
  /** Something typed is not on the server yet; `busy`: or is on its way. */
  const unsaved = () => dirty.current;
  const busy = useCallback(() => dirty.current || inFlight.current !== null, []);

  /** What was sent is not saved: it stays on the screen, still to be saved. */
  const notSaved = useCallback(
    (refusal: { code?: string; error: string } | null) => {
      dirty.current = true;
      if (!refusal) {
        failures.current = navigator.onLine ? failures.current + 1 : 0;
        const online = failures.current < MANY_FAILURES ? UNREACHABLE : RELOAD;
        const message = navigator.onLine ? online : OFFLINE;
        setSave({ status: "error", message, retry: true });
        return;
      }
      failures.current = 0;
      if (refusal.code === "DOSSIER_SESSION_EXPIRED") {
        expired.current = true;
        setSave({ status: "expired", message: refusal.error });
      } else {
        // The other refusals would be the same ten seconds later.
        const retry = refusal.code === "RATE_LIMITED";
        setSave({ status: "error", message: refusal.error, retry });
        // Sent from here: the signature follows. Sent from another tab: what is typed here stays.
        if (refusal.code === "DOSSIER_SENT" && maybeSent.current) router.refresh();
      }
    },
    [router],
  );

  /** Saves now what is not saved yet. `quiet`: the message shown stays until the answer. */
  const flush = useCallback(
    async (quiet = false): Promise<void> => {
      window.clearTimeout(timer.current);
      while (inFlight.current) await inFlight.current;
      if (!dirty.current || expired.current) return;
      dirty.current = false;
      if (!quiet) setSave({ status: "saving" });
      const run = (async () => {
        try {
          const result = await actions.save({ ...scope, data: draftRef.current });
          if (!result.ok) {
            notSaved(result);
            return;
          }
          failures.current = 0;
          lastSaved.current = result.data.savedAt;
          // Something typed meanwhile is still to be saved: not « Enregistré » yet.
          if (!dirty.current) setSave({ status: "saved", at: result.data.savedAt });
        } catch {
          notSaved(null);
        }
      })();
      inFlight.current = run;
      await run;
      inFlight.current = null;
    },
    [actions, scope, notSaved],
  );
  const latestFlush = useRef(flush);
  useEffect(() => {
    latestFlush.current = flush;
  }, [flush]);

  // On a weak network the browser may never say that it is back.
  useEffect(() => {
    if (save.status !== "error" || !save.retry) return;
    const again = window.setTimeout(() => void latestFlush.current(true), RETRY_MS);
    return () => {
      window.clearTimeout(again);
    };
  }, [save]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void latestFlush.current();
      else void refreshOldTab();
    };
    // An old tab coming back: the dossier may have been filled in another one since.
    const refreshOldTab = async () => {
      if (busy()) return;
      // Without a network, `refresh` would replace the page by the browser's error page.
      const reached = await fetch("/api/health", { cache: "no-store" }).catch(() => null);
      if (reached?.ok && !busy()) router.refresh();
    };
    const onOnline = () => void latestFlush.current();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [router, busy]);
  // Leaving through a link of the page: the last answer leaves too.
  useEffect(() => () => void latestFlush.current(), []);

  // --- Newer answers on the server ----------------------------------------
  // After a reload, the last save leaves with the old page and lands once this
  // one is made: ask the server again.
  useEffect(() => {
    const [entry] = performance.getEntriesByType("navigation");
    if ((entry as PerformanceNavigationTiming | undefined)?.type !== "reload") return;
    router.refresh();
    const again = window.setTimeout(() => {
      if (!busy()) router.refresh();
    }, 2000);
    return () => {
      window.clearTimeout(again);
    };
  }, [router, busy]);
  // The page made again by the server: its files, and its answers if they are
  // newer than the last save and nothing typed here is waiting. The echo of
  // the last save is skipped: it would move what is being typed.
  useEffect(() => {
    setAttachments(view.attachments);
    if (busy() || view.savedAt <= lastSaved.current) return;
    lastSaved.current = view.savedAt;
    draftRef.current = view.data;
    setDraft(view.data);
    setServerIssues(null);
    setSave({ status: "saved", at: view.savedAt });
  }, [view, busy]);

  const change = (next: DossierDraft) => {
    draftRef.current = next;
    setDraft(next);
    setServerIssues(null);
    setSubmitError(null);
    dirty.current = true;
    maybeSent.current = false;
    if (!expired.current) setSave({ status: "saving" });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 1000);
  };
  const patch = <K extends keyof DossierDraft>(
    section: K,
    value: Partial<NonNullable<DossierDraft[K]>>,
  ) => {
    const before = (draftRef.current[section] ?? {}) as object;
    change({ ...draftRef.current, [section]: { ...before, ...value } });
  };
  const setText = (section: TextSection, name: string, value: string) => {
    patch(section, { [name]: value } as Partial<NonNullable<DossierDraft[TextSection]>>);
  };

  // --- Address suggestions (step 16) ----------------------------------------
  const suggestAddress = useCallback<SuggestAddress>(
    async (kind, q) => {
      if (personId) {
        const result = await actions.suggestAddress?.({ personId, kind, q });
        return result?.ok ? result.data : [];
      }
      try {
        const response = await fetch("/dossier/adresse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, q }),
          cache: "no-store",
        });
        if (!response.ok) return [];
        const body = (await response.json()) as { suggestions?: AddressSuggestion[] };
        return body.suggestions ?? [];
      } catch {
        return [];
      }
    },
    [actions, personId],
  );

  /** A suggestion fills the address fields of its section; everything stays editable. */
  const pickAddress = (section: TextSection, assist: string, s: AddressSuggestion) => {
    const streetKey = section === "contact" ? "street" : "address";
    const fields: Record<string, string> = { postalCode: s.postalCode, city: s.city };
    if (assist === "address") {
      if (s.street) fields[streetKey] = s.street;
      fields.country = s.country;
    }
    patch(section, fields as Partial<NonNullable<DossierDraft[TextSection]>>);
  };

  const retry = () => {
    expired.current = false;
    dirty.current = true;
    void flush();
  };

  // --- Navigation ---------------------------------------------------------
  const showErrors = (target: DossierStep) => {
    setAttempted((s) => new Set(s).add(target));
  };
  const goTo = (target: DossierStep) => {
    void flush();
    setStep(target);
  };
  // With the new step on screen, not a frame later: the person may already be typing.
  const shown = useRef(step);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    window.scrollTo({ top: 0 });
    headingRef.current?.focus();
  }, [step]);
  const next = () => {
    const target = current === "accueil" && started ? resumeStep : steps[index + 1];
    if (!target) return;
    if (number > 0 && stepIssues.length > 0 && !flagged) {
      showErrors(current);
      return;
    }
    goTo(target);
  };
  const previous = () => {
    const target = steps[index - 1];
    if (target) goTo(target);
  };

  // --- Attachments --------------------------------------------------------
  // Kept here, not in the field: the candidate may leave the step meanwhile.
  const addAttachment = async (kind: DossierAttachmentKind, file: File) => {
    const form = new FormData();
    if (personId) form.set("personId", personId);
    form.set("submissionId", submissionId);
    form.set("kind", kind);
    form.set("file", file);
    const fileName = file.name;
    const failed = (message: string) => {
      setUploads((all) => ({ ...all, [kind]: { status: "failed", fileName, message } }));
    };
    setUploads((all) => ({ ...all, [kind]: { status: "sending", fileName } }));
    try {
      const result = await actions.addAttachment(form);
      if (!result.ok) {
        failed(result.error);
        return;
      }
      // The page made again by this action may already show it.
      setAttachments((list) => [...list.filter((a) => a.id !== result.data.id), result.data]);
      setUploads(({ [kind]: _stored, ...others }) => others);
      setServerIssues(null);
    } catch {
      failed("Vérifie ta connexion et réessaie.");
    } finally {
      setSubmitError(null);
    }
  };
  const removeAttachment = async (attachmentId: string) => {
    try {
      const result = await actions.removeAttachment({ ...scope, attachmentId });
      if (!result.ok) return result.error;
      setAttachments((list) => list.filter((a) => a.id !== attachmentId));
      setServerIssues(null);
      return null;
    } catch {
      return "La pièce n'a pas pu être retirée. Réessaie.";
    }
  };

  // --- Submission ---------------------------------------------------------
  const submit = async () => {
    setAttempted(new Set(steps));
    setSubmitError(null);
    if (clientIssues.length > 0) {
      setSubmitError("Le dossier est incomplet : complète les points ci-dessus.");
      return;
    }
    if (Object.values(uploads).some((u) => u.status === "sending")) {
      setSubmitError(
        "Un fichier est encore en cours d'envoi. Attends quelques secondes, puis réessaie.",
      );
      return;
    }
    setSubmitting(true);
    window.clearTimeout(timer.current);
    while (inFlight.current) await inFlight.current;
    dirty.current = false;
    // The link may have been opened again elsewhere: this answer tells.
    expired.current = false;
    maybeSent.current = true;
    const sending = actions.submit({ ...scope, data: draftRef.current });
    // Sending saves too: no other save meanwhile.
    inFlight.current = sending.then(
      () => undefined,
      () => undefined,
    );
    try {
      const result = await sending;
      if (!result.ok) {
        notSaved(result);
        setSubmitError(result.error);
      } else if (result.data.submitted) {
        dirty.current = false;
        setSubmitted(true);
        window.scrollTo({ top: 0 });
      } else {
        failures.current = 0;
        maybeSent.current = false;
        lastSaved.current = result.data.savedAt;
        if (!unsaved()) setSave({ status: "saved", at: result.data.savedAt });
        setServerIssues(result.data.issues);
        setSubmitError("Le dossier est incomplet : complète les points ci-dessus.");
      }
    } catch {
      notSaved(null);
      setSubmitError(NOT_SENT);
    } finally {
      inFlight.current = null;
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <DossierSubmitted
        exitHref={exitHref}
        onContinue={() => {
          router.refresh();
        }}
      />
    );
  }

  const fields = STEP_FIELDS[current];
  const stepNumber = `Étape ${String(number)} sur ${String(numbered.length)}`;
  const intro = STEP_INTRO[current];
  const firstName = draft.identity?.firstName?.trim();
  const title =
    current === "accueil"
      ? `Bonjour${firstName ? ` ${firstName}` : ""}`
      : DOSSIER_STEP_LABELS[current];
  const nextLabel =
    current === "accueil"
      ? !started
        ? "Commencer"
        : resumeStep === "relecture"
          ? "Relire et envoyer"
          : "Reprendre"
      : flagged
        ? "Continuer quand même"
        : number === numbered.length
          ? "Relire"
          : "Continuer";
  const minor = steps.includes("representant");
  // An authorisation that failed is no longer needed once she is an adult.
  const { PARENTAL_AUTH: authorisation, ...otherUploads } = uploads;
  const shownUploads: Uploads =
    age !== null && age >= 18 && authorisation?.status === "failed" ? otherUploads : uploads;
  const filesOf = (kind: DossierAttachmentKind) => attachments.filter((a) => a.kind === kind);
  const attachmentProps = {
    enabled: view.attachmentsEnabled,
    onAdd: (kind: DossierAttachmentKind, file: File) => void addAttachment(kind, file),
    onRemove: removeAttachment,
  };

  return (
    <div className="flex flex-col gap-5">
      {number > 0 && (
        <ProgressBar
          value={number}
          max={numbered.length}
          label="Avancement du dossier"
          valueText={stepNumber}
          showValue
        />
      )}
      {save.status === "expired" && (
        <div role="alert" className="flex flex-col gap-2 rounded-inner bg-danger-soft p-4">
          <p className="text-small font-medium text-danger-ink">{save.message}</p>
          <Button
            type="button"
            variant="outline"
            leftIcon={<RotateCw className="size-4" />}
            onClick={retry}
            className="self-start"
          >
            Réessayer d&apos;enregistrer
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <h2
          ref={headingRef}
          tabIndex={-1}
          aria-describedby={number > 0 ? "dossier-step-number" : undefined}
          className="text-title text-ink outline-none"
          data-testid="dossier-step-title"
        >
          {title}
        </h2>
        {number > 0 && (
          <span id="dossier-step-number" hidden>
            {stepNumber}
          </span>
        )}
        {intro && <p className="text-body text-ink-2">{intro}</p>}
      </div>

      {current === "accueil" && (
        <HomeStep
          steps={numbered}
          draft={draft}
          issues={clientIssues}
          onSite={view.mode === "ON_SITE"}
          hasWarnings={view.warnings.length > 0}
          onGoTo={goTo}
        />
      )}

      {fields && (
        <FieldsStep
          key={current}
          step={current}
          fields={fields}
          draft={draft}
          today={view.today}
          errorOf={errorOf}
          onText={(def, value) => {
            setText(def.section, def.name, value);
          }}
          suggest={suggestAddress}
          onPick={(def, s) => {
            if ("assist" in def && def.assist) pickAddress(def.section, def.assist, s);
          }}
        />
      )}
      {current === "representant" && (
        <AttachmentField
          {...attachmentProps}
          kind="PARENTAL_AUTH"
          required={age !== null && age < 16}
          hint="Obligatoire avant 16 ans. Une photo du papier signé suffit."
          files={filesOf("PARENTAL_AUTH")}
          upload={uploads.PARENTAL_AUTH}
          error={errorOf("PARENTAL_AUTH")}
        />
      )}
      {current === "profil" && (
        <>
          <ProfileStep
            draft={draft}
            catalog={view.diplomaCatalog}
            errorOf={errorOf}
            onCrf={(value) => {
              patch("crf", value);
            }}
            onProfile={(value) => {
              patch("profile", value);
            }}
          />
          <AttachmentField
            {...attachmentProps}
            kind="ADHESION"
            required={false}
            hint="Seulement si l'unité locale te l'a remise."
            files={filesOf("ADHESION")}
            upload={uploads.ADHESION}
          />
          {!minor && (filesOf("PARENTAL_AUTH").length > 0 || shownUploads.PARENTAL_AUTH) && (
            <AttachmentField
              {...attachmentProps}
              kind="PARENTAL_AUTH"
              required={false}
              hint={
                age === null
                  ? "Indique ta date de naissance pour savoir si elle est demandée."
                  : "Elle ne sert qu'avant 18 ans. Tu peux la retirer."
              }
              files={filesOf("PARENTAL_AUTH")}
              upload={uploads.PARENTAL_AUTH}
              removeOnly
            />
          )}
        </>
      )}
      {current === "relecture" && (
        <ReviewStep
          steps={numbered}
          draft={draft}
          attachments={attachments}
          uploads={shownUploads}
          issues={issues}
          rgpdNotice={view.rgpdNotice}
          onGoTo={(target) => {
            showErrors(target);
            goTo(target);
          }}
          onConsent={(value) => {
            patch("consent", { rgpd: value });
          }}
          consentError={errorOf("rgpd")}
        />
      )}

      {flagged && (
        <p
          role="alert"
          className="rounded-inner bg-warn-soft p-4 text-small font-semibold text-warn-ink"
        >
          {flagText(missing, stepIssues.length - missing)}
        </p>
      )}
      {submitError && current === "relecture" && (
        <p role="alert" className="text-small font-medium text-danger-ink">
          {submitError}
        </p>
      )}

      <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-between">
        {index > 0 && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            leftIcon={<ArrowLeft className="size-4" />}
            onClick={previous}
          >
            Précédent
          </Button>
        )}
        {current === "relecture" ? (
          <Button
            type="button"
            size="lg"
            leftIcon={<Send className="size-4" />}
            loading={submitting}
            onClick={() => void submit()}
          >
            Envoyer mon dossier
          </Button>
        ) : (
          <Button
            type="button"
            size="lg"
            rightIcon={<ArrowRight className="size-4" />}
            onClick={next}
          >
            {nextLabel}
          </Button>
        )}
      </div>
      <SaveStatus state={save} onRetry={retry} />
    </div>
  );
}

function SaveStatus({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex min-h-11 items-center justify-center gap-2 text-center text-small",
        state.status === "error" ? "text-danger-ink" : "text-muted",
      )}
      data-testid="dossier-save-status"
    >
      {state.status === "saved" && <>Enregistré à {timeFormatter.format(new Date(state.at))}</>}
      {state.status === "saving" && <>Enregistrement…</>}
      {state.status === "error" && (
        <>
          <span>{state.message}</span>
          <button
            type="button"
            className="min-h-11 rounded-control px-2 font-medium text-ink underline focus-ring"
            onClick={onRetry}
          >
            Réessayer
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Confirmation once the dossier is sent (the signature follows), or once it
 * is signed (the page of a used link).
 */
export function DossierSubmitted({
  exitHref,
  signed = false,
  previewBase,
  onContinue,
}: {
  exitHref?: string;
  signed?: boolean;
  /** Base address of the documents to read, once signed. */
  previewBase?: string;
  onContinue?: () => void;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-4">
        <CircleCheck className="size-10 text-ink" aria-hidden="true" />
        <h2 className="text-title text-ink" data-testid="dossier-step-title">
          {signed ? "Le dossier est signé" : "Ton dossier a bien été envoyé"}
        </h2>
        <p className="text-body text-ink-2">
          {signed
            ? "Merci. L'unité locale signe à son tour la charte, puis te remet les documents signés."
            : "Merci. Il reste une étape : signer les documents."}
        </p>
        {!signed && (
          <p className="text-small text-muted">
            Le dossier ne se modifie plus. Pour une correction, contacte l&apos;unité locale.
          </p>
        )}
        {signed && previewBase && <EnclosureLinks base={previewBase} />}
        {onContinue && (
          <Button size="lg" onClick={onContinue}>
            Signer mon dossier
          </Button>
        )}
        {exitHref && !onContinue && (
          <Button asChild size="lg">
            <Link href={exitHref}>Rendre l&apos;appareil au responsable</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
