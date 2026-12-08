import { headers } from "next/headers";
import type { SignFormData } from "@/lib/signatureForms";
import type { Db } from "../db";
import { signAsParty, type SigningState } from "../dossier/signing";
import type { Actor } from "../policy/types";
import { getStorage } from "../storage";

/**
 * The signature actions of both entry points (candidate's link, on-site
 * mode). The caller resolved the dossier; this module never reads a cookie.
 */

async function client(): Promise<{ userAgent: string | null; ip: string | null }> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded !== undefined && forwarded !== "" ? forwarded : h.get("x-real-ip");
  return { userAgent: h.get("user-agent"), ip };
}

export async function submitSignature(
  db: Db,
  submissionId: string,
  input: SignFormData,
  responsible?: Actor,
): Promise<SigningState> {
  const { userAgent, ip } = await client();
  return signAsParty(db, getStorage(), {
    submissionId,
    role: input.role,
    // On site, only the identity checked in person; online, the dossier link.
    verification: responsible
      ? { kind: "in-person", actor: responsible, confirmed: input.confirmed }
      : { kind: "link" },
    signature:
      input.kind === "drawn" && input.png
        ? { kind: "drawn", png: new Uint8Array(await input.png.arrayBuffer()) }
        : { kind: "typed", name: input.typedName ?? "" },
    userAgent,
    ip,
  });
}
