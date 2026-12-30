"use server";

import { z } from "zod";
import { attachmentFormInput, removeAttachmentInput, saveDossierInput } from "@/lib/dossierForms";
import { definePublicAction } from "@/server/actions/defineAction";
import { getDb } from "@/server/db";
import { signFormInput } from "@/lib/signatureForms";
import {
  requireCandidate,
  requireSigningCandidate,
  setDossierCookie,
} from "@/server/dossier/current";
import { refuseOtherDossier } from "@/server/dossier/sameDossier";
import { refreshToday } from "@/server/refreshToday";
import {
  addDossierFormAttachment,
  formActor,
  removeDossierFormAttachment,
  saveDossierForm,
  submitDossierForm,
} from "@/server/services/dossierForm";
import { openDossierLink } from "@/server/services/dossiers";
import { submitSignature } from "@/server/services/signatureForm";
import { enforceRateLimit } from "@/server/rateLimit";
import { getStorage } from "@/server/storage";

/*
 * The candidate's actions (no responsible session). Each one resolves the
 * dossier cookie (`requireCandidate`: link still active, cookie renewed);
 * the person and the draft come from the link, never from the input. The
 * input only says which dossier the page shows, to refuse a write meant for
 * another one (`refuseOtherDossier`).
 */

/**
 * Exchange of the link token (read by `/dossier/ouvrir` from the address
 * fragment, sent in the POST body) for the dossier cookie. The answer never
 * says why a token is refused.
 */
export const openDossierLinkAction = definePublicAction({
  input: z.object({ token: z.string().max(200) }),
  handler: async ({ input }) => {
    await enforceRateLimit(getDb(), "dossierOpen");
    const outcome = await openDossierLink(getDb(), input.token);
    if (!outcome.ok) return { ok: false as const };
    await setDossierCookie(outcome.linkId);
    return { ok: true as const };
  },
});

export const saveDossierAction = definePublicAction({
  input: saveDossierInput,
  handler: async ({ input }) => {
    await enforceRateLimit(getDb(), "dossierWrite");
    await refuseOtherDossier(getDb(), input.submissionId);
    const context = await requireCandidate(getDb());
    return saveDossierForm(getDb(), context, input.data, formActor(context));
  },
});

export const addDossierAttachmentAction = definePublicAction({
  input: attachmentFormInput,
  handler: async ({ input }) => {
    await enforceRateLimit(getDb(), "dossierWrite");
    await refuseOtherDossier(getDb(), input.submissionId);
    const context = await requireCandidate(getDb());
    return addDossierFormAttachment(getDb(), getStorage(), context, input, formActor(context));
  },
});

export const removeDossierAttachmentAction = definePublicAction({
  input: removeAttachmentInput,
  handler: async ({ input }) => {
    await refuseOtherDossier(getDb(), input.submissionId);
    const context = await requireCandidate(getDb());
    return removeDossierFormAttachment(getDb(), context, input.attachmentId, formActor(context));
  },
});

export const submitDossierAction = definePublicAction({
  input: saveDossierInput,
  handler: async ({ input }) => {
    await enforceRateLimit(getDb(), "dossierWrite");
    await refuseOtherDossier(getDb(), input.submissionId);
    const context = await requireCandidate(getDb());
    const result = await submitDossierForm(getDb(), context, input.data, formActor(context));
    refreshToday();
    return result;
  },
});

/**
 * Signs (trace or typed name) for the next signer, from the dossier link:
 * no code (ADR-072).
 */
export const signDossierAction = definePublicAction({
  input: signFormInput,
  handler: async ({ input }) => {
    await enforceRateLimit(getDb(), "dossierWrite");
    await refuseOtherDossier(getDb(), input.submissionId);
    const context = await requireSigningCandidate(getDb());
    const state = await submitSignature(getDb(), context.submissionId, input);
    refreshToday();
    return state;
  },
});
