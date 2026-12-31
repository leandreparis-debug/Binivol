// @vitest-environment node
import { expect, it, vi } from "vitest";
import { isServerActionFile, isTestFile, sourceFiles } from "@/test/architecture/sourceFiles";
import { refreshToday } from "../refreshToday";

const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath }));

/**
 * The actions that change nothing of « Aujourd'hui »: neither a line, nor a
 * correction, nor what is coming, nor who follows what. Any other action calls
 * `refreshToday`: a new one either calls it or is added here on purpose.
 */
const NOT_A_SOURCE = [
  // Reading, or a preview.
  "linkablePersonAction",
  "matrixCellAction",
  "notificationsAction",
  "previewIndicatorsAction",
  "readDossierReviewAction",
  "readGaiaSheetAction",
  "revealEmergencyContactsAction",
  "revealSensitiveAction",
  "simulateImportAction",
  "suggestOnSiteAddressAction",
  "todoDetailAction",
  // The session, the access links, the bell, e-mails.
  "completeAccessLinkAction",
  "demoSignInAction",
  "inspectAccessLinkAction",
  "issueAccessLinkAction",
  "markAllReadAction",
  "markReadAction",
  "passwordSignInAction",
  "signOutAction",
  // The journal and the note of a person.
  "addCommentAction",
  "archiveCommentAction",
  "noteProposalAction",
  "saveNoteAction",
  // A dossier being filled in, before it is sent; its link opened or e-mailed; its final e-mail.
  "addDossierAttachmentAction",
  "addOnSiteAttachmentAction",
  "openDossierLinkAction",
  "openOnSiteAction",
  "removeDossierAttachmentAction",
  "removeOnSiteAttachmentAction",
  "resendFinalMailAction",
  "saveDossierAction",
  "saveOnSiteDossierAction",
  "sendDossierLinkAction",
  // Files left in the storage by a purge.
  "retryOrphansAction",
];

/** Each action with its code, and whether it calls `refreshToday`, itself or by the `refresh` of its file. */
const actions = sourceFiles()
  .filter((f) => !isTestFile(f.file) && isServerActionFile(f.content))
  .flatMap(({ file, content }) => {
    const helper = /(?:const refresh = \(\) => \{|function refresh\(\)[^{]*\{)([^}]*)\}/.exec(
      content,
    );
    const byHelper = helper?.[1]?.includes("refreshToday()") ?? false;
    return content
      .split(/^export const /m)
      .slice(1)
      .map((code) => ({
        file,
        name: /^\w+/.exec(code)?.[0] ?? "",
        refreshes: code.includes("refreshToday()") || (byHelper && code.includes("refresh()")),
      }));
  });

it("every action that writes a source of « Aujourd'hui » refreshes it", () => {
  expect(actions.length).toBeGreaterThan(60);
  const silent = actions.filter((a) => !a.refreshes && !NOT_A_SOURCE.includes(a.name));
  expect(silent.map((a) => `${a.file}#${a.name}`)).toEqual([]);
});

it("the list of the others is up to date", () => {
  const names = actions.map((a) => a.name);
  expect(NOT_A_SOURCE.filter((name) => !names.includes(name))).toEqual([]);
});

it("refreshes every page, the badge of the layout included", () => {
  refreshToday();
  expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/", "layout");
});
