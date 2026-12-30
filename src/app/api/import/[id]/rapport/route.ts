import { NextResponse } from "next/server";
import { getActor } from "@/server/auth/actor";
import { getDb } from "@/server/db";
import { can } from "@/server/policy/can";
import { importReportExport } from "@/server/services/exports";
import { defineRoute } from "@/server/route";

export const dynamic = "force-dynamic";

/**
 * CSV of a stored import report (`import.run`). The download is written to the
 * access log by the service, like the other exports.
 */
export const GET = defineRoute<{ params: Promise<{ id: string }> }>(
  "api/import/[id]/rapport",
  async (_request, { params }) => {
    const actor = await getActor();
    if (!actor) return new NextResponse("Connexion requise.", { status: 401 });
    if (!can(actor, "import.run").allowed)
      return new NextResponse("Accès refusé.", { status: 403 });
    const { id } = await params;
    const report = await importReportExport(getDb(), actor, id);
    if (!report) return new NextResponse("Rapport introuvable.", { status: 404 });
    return new NextResponse(report.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${report.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  },
);
