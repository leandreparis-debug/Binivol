// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as candidateGet } from "@/app/(public)/dossier/apercu/[document]/route";
import { GET as responsibleGet } from "@/app/(app)/benevoles/[ref]/dossier/apercu/[document]/route";
import { getActor } from "@/server/auth/actor";
import { candidateSession } from "@/server/dossier/current";
import { previewDocument, signatureStatus } from "@/server/dossier/signing";
import { DomainError } from "@/server/errors";
import { can } from "@/server/policy/can";
import { lookupPerson } from "@/server/services/personProfile";

vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/auth/actor", () => ({ getActor: vi.fn() }));
vi.mock("@/server/dossier/current", () => ({ candidateSession: vi.fn() }));
vi.mock("@/server/policy/can", () => ({ can: vi.fn() }));
vi.mock("@/server/services/personProfile", () => ({ lookupPerson: vi.fn() }));
vi.mock("@/server/dossier/signing", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  previewDocument: vi.fn(),
  signatureStatus: vi.fn(),
}));

const request = new Request("http://localhost/");
const candidate = (document: string) =>
  candidateGet(request, { params: Promise.resolve({ document }) });
const responsible = (document: string) =>
  responsibleGet(request, { params: Promise.resolve({ ref: "P-00001", document }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(previewDocument).mockResolvedValue({
    bytes: new Uint8Array([37, 80, 68, 70]),
    fileName: "x.pdf",
    disposition: "inline",
  });
});

const isEnclosure = async (response: Response) => {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/pdf");
  expect(response.headers.get("content-disposition")).toMatch(/^inline/);
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(1000);
};

describe("candidate's link", () => {
  const session = (state: string) => {
    vi.mocked(candidateSession).mockResolvedValue({
      state,
      context: { submissionId: "sub_1" },
    } as never);
  };

  it.each(["reglement", "conduite"])("%s: before and after the signature", async (key) => {
    for (const state of ["signing", "submitted"]) {
      session(state);
      await isEnclosure(await candidate(key));
    }
  });

  it.each(["reglement", "conduite", "charte"])("%s: refused without the link", async (key) => {
    for (const state of ["none", "active"]) {
      session(state);
      expect((await candidate(key)).status).toBe(403);
    }
  });

  it("the documents of the dossier stay closed once it is signed", async () => {
    session("submitted");
    expect((await candidate("charte")).status).toBe(403);
    session("signing");
    expect((await candidate("charte")).status).toBe(200);
  });

  it.each(["autre", "constructor"])("unknown document %s: 404", async (key) => {
    session("signing");
    expect((await candidate(key)).status).toBe(404);
  });
});

describe("responsible", () => {
  beforeEach(() => {
    vi.mocked(getActor).mockResolvedValue({ userId: "u_1" } as never);
    vi.mocked(lookupPerson).mockResolvedValue({ status: "found", personId: "p_1" } as never);
    vi.mocked(can).mockReturnValue({ allowed: true } as never);
    vi.mocked(signatureStatus).mockResolvedValue({ submissionId: "sub_1" } as never);
  });

  it.each(["reglement", "conduite"])("%s: served", async (key) => {
    await isEnclosure(await responsible(key));
  });

  it.each([
    ["SIGNATURE_STATE", 409],
    ["TEMPLATE_MODIFIED", 503],
  ] as const)("a preview refused with %s: status %i and its message", async (code, status) => {
    vi.mocked(previewDocument).mockRejectedValue(new DomainError(code, "Ouvre le PDF signé."));
    const response = await responsible("dossier");
    expect(response.status).toBe(status);
    expect(await response.text()).toBe("Ouvre le PDF signé.");
  });

  it.each(["reglement", "charte"])("%s: same refusals as the other documents", async (key) => {
    vi.mocked(signatureStatus).mockResolvedValue(null);
    expect((await responsible(key)).status).toBe(404);
    vi.mocked(can).mockReturnValue({ allowed: false } as never);
    expect((await responsible(key)).status).toBe(403);
    vi.mocked(lookupPerson).mockResolvedValue({ status: "notFound" } as never);
    expect((await responsible(key)).status).toBe(404);
    vi.mocked(getActor).mockResolvedValue(null);
    expect((await responsible(key)).status).toBe(401);
  });
});
