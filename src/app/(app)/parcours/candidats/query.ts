import type { RawParams } from "@/lib/directoryFilters";
import { OPEN_STAGES, type OpenStage } from "@/server/candidacy/machine";

/**
 * The address of the candidates (`/parcours/candidats`): reading it and writing
 * it back. Pure and client-safe. Unknown or malformed values are ignored.
 */
const PATH = "/parcours/candidats";

export interface CandidatesQuery {
  /** `null`: everybody's; `moi`; or the id of an account. */
  responsable: string | null;
  retard: boolean;
  source: string | null;
  abandons: boolean;
  gaia: boolean;
  etape: OpenStage | null;
}

export const NO_FILTER: CandidatesQuery = {
  responsable: null,
  retard: false,
  source: null,
  abandons: false,
  gaia: false,
  etape: null,
};

export function parseCandidatesQuery(raw: RawParams): CandidatesQuery {
  const get = (key: string) => {
    const value = raw[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const owner = get("responsable");
  const source = get("source")?.trim().slice(0, 100) ?? null;
  return {
    // `tous`, still in the links of « Chiffres », is what the page shows by default.
    responsable: owner === "moi" || (owner && /^[a-z0-9_]{5,40}$/i.test(owner)) ? owner : null,
    retard: get("retard") === "1",
    source: source === "" ? null : source,
    abandons: get("abandons") === "1",
    gaia: get("gaia") === "1",
    etape: OPEN_STAGES.find((stage) => stage === get("etape")) ?? null,
  };
}

const withQuery = (query: URLSearchParams) => {
  const text = query.toString();
  return text ? `${PATH}?${text}` : PATH;
};

export function candidatesHref(query: CandidatesQuery): string {
  const out = new URLSearchParams();
  if (query.responsable) out.set("responsable", query.responsable);
  if (query.retard) out.set("retard", "1");
  if (query.source) out.set("source", query.source);
  if (query.abandons) out.set("abandons", "1");
  if (query.gaia) out.set("gaia", "1");
  if (query.etape) out.set("etape", query.etape);
  return withQuery(out);
}

/** Where `/candidats` leads: every parameter is kept, the former `relance=1` is read as `retard=1`. */
export function oldCandidatesHref(raw: RawParams): string {
  const out = new URLSearchParams();
  const late = [raw.relance].flat()[0] === "1";
  for (const [key, value] of Object.entries(raw)) {
    if (late && (key === "relance" || key === "retard")) continue;
    for (const one of [value].flat()) if (one !== undefined) out.append(key, one);
  }
  if (late) out.set("retard", "1");
  return withQuery(out);
}
