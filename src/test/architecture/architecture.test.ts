// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isServerActionFile, isTestFile, sourceFiles } from "./sourceFiles";

const files = sourceFiles();

describe("architecture: server actions", () => {
  const actionFiles = files.filter((f) => isServerActionFile(f.content));

  it("finds the server action files", () => {
    expect(actionFiles.length).toBeGreaterThan(0);
  });

  it("every export of a 'use server' file goes through defineAction or definePublicAction", () => {
    const offenders: string[] = [];
    for (const { file, content } of actionFiles) {
      for (const match of content.matchAll(/^export\s+(?!type\b|interface\b)(.*)$/gm)) {
        const line = match[1] ?? "";
        const wrapped = /^const\s+\w+\s*=\s*(defineAction|definePublicAction)\(/.test(line);
        if (!wrapped) offenders.push(`${file}: export ${line.slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the public actions (no session required) are exactly the expected closed list", () => {
    const publicActions = actionFiles
      .flatMap(({ file, content }) =>
        [...content.matchAll(/^export\s+const\s+(\w+)\s*=\s*definePublicAction\(/gm)].map(
          (m) => `${file}#${m[1] ?? ""}`,
        ),
      )
      .sort();
    // Adding a public action must be a deliberate change of this list.
    expect(publicActions).toEqual([
      "src/app/(app)/actions.ts#signOutAction",
      "src/app/(auth)/acces/actions.ts#completeAccessLinkAction",
      "src/app/(auth)/acces/actions.ts#inspectAccessLinkAction",
      "src/app/(auth)/connexion/actions.ts#demoSignInAction",
      "src/app/(auth)/connexion/actions.ts#passwordSignInAction",
      "src/app/(public)/dossier/actions.ts#addDossierAttachmentAction",
      "src/app/(public)/dossier/actions.ts#openDossierLinkAction",
      "src/app/(public)/dossier/actions.ts#removeDossierAttachmentAction",
      "src/app/(public)/dossier/actions.ts#saveDossierAction",
      "src/app/(public)/dossier/actions.ts#signDossierAction",
      "src/app/(public)/dossier/actions.ts#submitDossierAction",
    ]);
  });

  it("no server action is defined inline in a component", () => {
    const inline = files.filter(
      ({ file, content }) =>
        !isServerActionFile(content) &&
        /^\s*["']use server["'];?\s*$/m.test(content) &&
        !isTestFile(file),
    );
    expect(inline.map((f) => f.file)).toEqual([]);
  });
});

describe("architecture: routes", () => {
  it("every route goes through defineRoute, but the health probe and Auth.js (own logger)", () => {
    const others = files
      .filter(({ file }) => /^src\/app\/.*\/route\.tsx?$/.test(file))
      .filter(
        ({ content }) =>
          !/\bdefineRoute[<(]/.test(content) || content.includes("export async function"),
      )
      .map((f) => f.file)
      .sort();
    expect(others).toEqual([
      "src/app/api/auth/[...nextauth]/route.ts",
      "src/app/api/health/route.ts",
    ]);
  });
});

describe("architecture: sensitive data", () => {
  // The only sensitive modules: sensitive.ts, the dossier store (step 7) and the
  // signature of the dossier (step 8: codes, signatures, final documents).
  const ALLOWED = new Set([
    "src/server/sensitive.ts",
    "src/server/dossier/store.ts",
    "src/server/dossier/signing.ts",
  ]);
  const DELEGATE =
    /\.(personSensitive|emergencyContact|document|dossierSubmission|dossierAttachment|signature|otpChallenge)\s*\.\s*\w+\s*\(/;
  const RELATION =
    /\b(sensitive|emergencyContacts|documents|submissions|attachments)\s*:\s*(true|\{)/;

  it("sensitive tables (and dossier drafts) are only queried in sensitive.ts and the dossier store", () => {
    const offenders = files
      .filter(({ file }) => !ALLOWED.has(file) && !isTestFile(file))
      .flatMap(({ file, content }) =>
        content
          .split("\n")
          .map((line, i) => ({ line, i }))
          .filter(({ line }) => DELEGATE.test(line) || RELATION.test(line))
          .map(({ line, i }) => `${file}:${i + 1}: ${line.trim()}`),
      );
    expect(offenders).toEqual([]);
  });

  it("the guard really detects a forbidden access", () => {
    expect(DELEGATE.test("await db.personSensitive.findMany()")).toBe(true);
    expect(DELEGATE.test("tx.document.findUnique({")).toBe(true);
    expect(RELATION.test("include: { sensitive: true }")).toBe(true);
    expect(DELEGATE.test('entity: "PersonSensitive"')).toBe(false);
    expect(DELEGATE.test("await tx.dossierSubmission.update({")).toBe(true);
    expect(DELEGATE.test("db.dossierAttachment.findMany()")).toBe(true);
    expect(RELATION.test("include: { attachments: { where } }")).toBe(true);
    expect(DELEGATE.test("tx.signature.create({")).toBe(true);
    expect(DELEGATE.test("db.otpChallenge.update({")).toBe(true);
  });
});

describe("architecture: sensitive modules", () => {
  it("the dossier tables are touched only by the dossier store and the signature module", () => {
    const touching = files
      .filter(({ file }) => !isTestFile(file))
      .filter(({ content }) =>
        /\.(dossierSubmission|dossierAttachment|signature|otpChallenge)\s*\.\s*\w+\s*\(/.test(
          content,
        ),
      )
      .map((f) => f.file)
      .sort();
    expect(touching).toEqual(["src/server/dossier/signing.ts", "src/server/dossier/store.ts"]);
  });
});

describe("architecture: erasure of the address and birth", () => {
  it("only sensitive.ts names the function that erases in the dossiers", () => {
    const naming = files
      .filter(({ file }) => !isTestFile(file))
      .filter(({ content }) => /\beraseDossierAnswers\b/.test(content))
      .map((f) => f.file)
      .sort();
    expect(naming).toEqual(["src/server/dossier/store.ts", "src/server/sensitive.ts"]);
  });

  /** Code files, tests aside, that name this function. */
  const callersOf = (name: string) =>
    files
      .filter(({ file }) => !isTestFile(file))
      .filter(({ content }) => new RegExp(`\\b${name}\\b`).test(content.replace(COMMENTS, "")))
      .map((f) => f.file)
      .sort();
  const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

  it("only the known paths erase, and only the known paths mark", () => {
    expect(callersOf("eraseIfReady")).toEqual([
      "src/server/dossier/signing.ts",
      "src/server/maintenance/sensitiveErasure.ts",
      "src/server/sensitive.ts",
      "src/server/services/candidacies.ts",
      "src/server/services/erasureRetry.ts",
    ]);
    // Not the daily retry: it never marks anybody.
    expect(callersOf("markForErasure")).toEqual([
      "src/server/maintenance/sensitiveErasure.ts",
      "src/server/sensitive.ts",
      "src/server/services/candidacies.ts",
    ]);
  });

  // Everything the repository holds: deployment, image, migrations, seed, start-up, CI, scripts.
  const everywhere = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
  })
    .split("\n")
    .filter((f) => f !== "" && !/^(docs|\.superpowers)\/|\.(png|pdf|ttf|woff2?|xlsx|ico)$/.test(f))
    .filter((f) => existsSync(f))
    .map((file) => ({ file, content: readFileSync(file, "utf8") }));

  it("only package.json, its script and its own files name the command", () => {
    const COMMAND =
      /sensitive:erase|erase-sensitive|maintenance\/sensitiveErasure|sensitiveErasureCommand/;
    expect(
      everywhere
        .filter(({ file, content }) => COMMAND.test(content) && !isTestFile(file))
        .map((f) => f.file)
        .sort(),
    ).toEqual([
      "package.json",
      "scripts/erase-sensitive.ts",
      "src/server/import/quotedBirths.ts",
      "src/server/maintenance/sensitiveErasure.ts",
    ]);
  });

  it("no deployment, image, migration, seed, start-up file nor script names the setting", () => {
    expect(
      everywhere
        .filter(
          ({ file, content }) =>
            content.includes("SENSITIVE_ERASURE") &&
            !/^(src\/server|e2e)\//.test(file) &&
            !isTestFile(file),
        )
        .map((f) => f.file)
        .sort(),
    ).toEqual([]);
  });
});

describe("architecture: database access", () => {
  it("components and pages never import the Prisma client", () => {
    const offenders = files
      .filter(
        ({ file }) =>
          (file.startsWith("src/app/") || file.startsWith("src/components/")) && !isTestFile(file),
      )
      .filter(({ content }) => /from\s+["']@\/generated\/prisma\/client["']/.test(content))
      .map((f) => f.file);
    expect(offenders).toEqual([]);
  });
});

describe("architecture: page guards", () => {
  // Pages of the signed-in area check their own access (the middleware is not a
  // security). The design-system showcase only shows fictitious components: the
  // (app) layout's sign-in check is enough there.
  const GUARDS = /\b(requirePageAccess|authorizePage|requireActor|requireDossierPage)\(/;
  const EXEMPT = new Set(["src/app/(app)/design/page.tsx", "src/app/(app)/design/erreur/page.tsx"]);
  const pages = files.filter(
    ({ file }) => /^src\/app\/\((app|onsite)\)\/.*page\.tsx$/.test(file) && !EXEMPT.has(file),
  );

  it("finds the pages", () => {
    expect(pages.length).toBeGreaterThan(20);
  });

  it("every signed-in page calls a page guard", () => {
    expect(pages.filter(({ content }) => !GUARDS.test(content)).map((p) => p.file)).toEqual([]);
  });
});
