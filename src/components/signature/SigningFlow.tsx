"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { CircleCheck, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { ProgressBar } from "@/components/ui/ProgressBar";
import type { ActionResult } from "@/server/actions/defineAction";
import type { SigningState } from "@/server/dossier/signing";
import { DocumentLink, EnclosureLinks } from "./DocumentLink";
import { SignaturePad, type SignatureValue } from "./SignaturePad";

export interface SigningActions {
  sign: (form: FormData) => Promise<ActionResult<SigningState>>;
}

export interface SigningFlowProps {
  initial: SigningState;
  actions: SigningActions;
  /** Base address of the documents: `<base><dossier|charte|aptitude|reglement|conduite>`. */
  previewBase: string;
  /** On-site mode: the person, the responsible who may check the identity, the way back. */
  onSite?: { personId: string; responsibleName: string; exitHref: string };
}

type Step = "overview" | "trace" | "confirm" | "done";
const STEPS: Step[] = ["overview", "trace", "confirm", "done"];

const LOST = "On ne sait pas si ta signature est enregistrée. Vérifie ta connexion et réessaie.";

/**
 * Signature of the dossier after its submission: the documents (previews),
 * the trace, the confirmation (on site, the identity checked in person),
 * then the end. For a minor, the legal guardian follows. No e-mail code
 * (ADR-072): the personal dossier link stands as the verification.
 */
export function SigningFlow({ initial, actions, previewBase, onSite }: SigningFlowProps) {
  const router = useRouter();
  const [state, setState] = useState<SigningState>(initial);
  const [step, setStep] = useState<Step>(initial.next ? "overview" : "done");
  const [signature, setSignature] = useState<SignatureValue | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const [handover, setHandover] = useState(false);
  const [pending, start] = useTransition();
  const headingRef = useRef<HTMLHeadingElement>(null);

  const go = (next: Step) => {
    setStep(next);
    setMessage(null);
  };

  // With the new step on screen, not a frame later: the person may already be in a field.
  // The signer counts too: the documents of the parent follow those of the volunteer.
  const shown = useRef({ step, next: state.next });
  useLayoutEffect(() => {
    if (shown.current.step === step && shown.current.next === state.next) return;
    shown.current = { step, next: state.next };
    window.scrollTo({ top: 0 });
    headingRef.current?.focus();
  }, [step, state.next]);

  // The page made again after « déjà enregistrée »: the answer was lost, not the signature.
  const outdated = useRef(false);
  useEffect(() => {
    if (!outdated.current || initial.next === state.next) return;
    outdated.current = false;
    setState(initial);
    setSignature(null);
    setConfirmed(false);
    go(initial.next ? "overview" : "done");
  }, [initial, state.next]);

  const role = state.next;
  const parentTurn = role === "PARENT";
  const signer = state.nextSigner;

  const sign = () => {
    // The button stays reachable while it sends: a second click must not sign again.
    if (pending || !role || !signature) return;
    const form = new FormData();
    if (onSite) form.set("personId", onSite.personId);
    form.set("submissionId", state.submissionId);
    form.set("role", role);
    form.set("confirmed", confirmed ? "1" : "0");
    form.set("kind", signature.kind);
    if (signature.kind === "drawn") form.set("png", signature.png, "signature.png");
    else form.set("typedName", signature.name);
    setMessage(null);
    start(async () => {
      const result = await actions.sign(form).catch(() => null);
      if (!result) {
        setMessage({ tone: "danger", text: LOST });
        return;
      }
      if (!result.ok) {
        // Back to the signature first: `go` clears the message.
        if (result.code === "SIGNATURE_INVALID") go("trace");
        setMessage({ tone: "danger", text: result.error });
        if (result.code === "SIGNATURE_STATE") {
          outdated.current = true;
          router.refresh();
        }
        return;
      }
      setState(result.data);
      setSignature(null);
      setConfirmed(false);
      if (result.data.next === "PARENT") {
        setHandover(true);
        go("overview");
      } else go("done");
    });
  };

  // The guardian's signature is placed on the charte only.
  const accepted = parentTurn
    ? `la ${state.documents.find((d) => d.key === "charte")?.label ?? "charte"}`
    : `tes trois documents : ${new Intl.ListFormat("fr").format(state.documents.map((d) => d.label))}`;

  const titles: Record<Step, string> = {
    overview: parentTurn ? "Au tour du parent ou tuteur" : "Signe tes trois documents",
    trace: parentTurn ? "Signature du parent ou tuteur" : "Ta signature",
    confirm: onSite ? "Vérification" : "Confirmation",
    done: "C'est signé, merci",
  };

  return (
    <div className="flex flex-col gap-4">
      {step !== "done" && (
        <ProgressBar
          value={STEPS.indexOf(step) + 1}
          max={3}
          label="Avancement de la signature"
          valueText={`Étape ${String(STEPS.indexOf(step) + 1)} sur 3`}
          showValue
        />
      )}
      <Card>
        <CardContent className="flex flex-col gap-5">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-title text-ink outline-none"
            data-testid="signing-title"
          >
            {titles[step]}
          </h2>

          {step === "overview" && (
            <>
              {(handover || parentTurn) && (
                <p role="status" className="rounded-inner bg-ok-soft p-3 text-small text-ok-ink">
                  La signature du bénévole est enregistrée.
                </p>
              )}
              <p className="text-body text-ink-2">
                {parentTurn
                  ? `${signer?.fullName ?? "Le parent ou tuteur"} lit les documents, puis signe la charte sur ${onSite ? "cet appareil, après la vérification de son identité" : "ce téléphone"}.`
                  : "Ton dossier est envoyé. Une seule signature suffit pour les trois."}
              </p>
              {!parentTurn && state.required.includes("PARENT") && (
                <p className="text-body text-ink-2">
                  Ton parent ou tuteur signera ensuite la charte.
                </p>
              )}
              <section aria-labelledby="signing-docs" className="flex flex-col gap-2">
                <h3 id="signing-docs" className="text-body font-semibold text-ink">
                  Les documents à signer
                </h3>
                <ul className="flex flex-col gap-2">
                  {state.documents.map((d) => (
                    <li key={d.key}>
                      <DocumentLink
                        href={`${previewBase}${d.key}`}
                        label={d.label}
                        hint="Voir l'aperçu (PDF)"
                      />
                    </li>
                  ))}
                </ul>
                <p className="text-small text-muted">
                  L&apos;aperçu montre les documents tels qu&apos;ils seront signés. L&apos;unité
                  locale te remettra les versions finales.
                </p>
              </section>
              <EnclosureLinks base={previewBase} />
              <Button
                type="button"
                size="lg"
                onClick={() => {
                  setHandover(false);
                  go("trace");
                }}
              >
                {parentTurn ? "Signer en tant que parent ou tuteur" : "Commencer la signature"}
              </Button>
            </>
          )}

          {step === "trace" && signer && (
            <>
              <p className="text-small text-muted">Signataire : {signer.fullName}</p>
              {message && (
                <p role="alert" className="text-small font-medium text-danger-ink">
                  {message.text}
                </p>
              )}
              <SignaturePad
                signerName={signer.fullName}
                submitLabel="Valider ma signature"
                onValidate={(value) => {
                  setSignature(value);
                  go("confirm");
                }}
              />
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  go("overview");
                }}
              >
                Revenir aux documents
              </Button>
            </>
          )}

          {step === "confirm" && signer && (
            <>
              {onSite ? (
                <Checkbox
                  id="signing-confirmed"
                  label={`J'ai vérifié l'identité de la personne (${onSite.responsibleName})`}
                  hint="Vérification en présence, par le responsable connecté."
                  checked={confirmed}
                  onChange={(e) => {
                    setConfirmed(e.target.checked);
                    setMessage(null);
                  }}
                />
              ) : (
                <p className="text-body text-ink-2">
                  En signant, tu confirmes être{" "}
                  <strong className="text-ink">{signer.fullName}</strong> et accepter {accepted}.
                </p>
              )}
              {message && (
                <p
                  role={message.tone === "danger" ? "alert" : "status"}
                  className={
                    message.tone === "danger"
                      ? "text-small font-medium text-danger-ink"
                      : "text-small font-medium text-ok-ink"
                  }
                >
                  {message.text}
                </p>
              )}
              <Button
                type="button"
                size="lg"
                leftIcon={<ShieldCheck aria-hidden="true" />}
                loading={pending}
                disabled={onSite ? !confirmed : false}
                onClick={sign}
              >
                Signer
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  go("trace");
                }}
              >
                Refaire ma signature
              </Button>
            </>
          )}

          {step === "done" && (
            <div className="flex flex-col items-start gap-4">
              <CircleCheck className="size-10 text-ink" aria-hidden="true" />
              <p className="text-body text-ink-2">
                L&apos;unité locale relit et signe à son tour, puis te remet les documents signés.
              </p>
              <EnclosureLinks base={previewBase} />
              {onSite && (
                <Button asChild size="lg">
                  <Link href={onSite.exitHref}>Rendre l&apos;appareil au responsable</Link>
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
