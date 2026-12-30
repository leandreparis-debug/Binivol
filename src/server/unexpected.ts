import { unstable_rethrow } from "next/navigation";
import { errorFrames, errorKind } from "./errors";

/**
 * An unexpected error may quote a value (an address, a birth), and Next prints
 * it whole in the server's log. Outside development, only its class, its code and
 * where it happened get there (ADR-084). Two layers: actions and routes throw
 * `withoutValues` instead; `guardConsole` cuts whatever Next prints by itself
 * (pages, layouts, metadata, work left behind). It cuts errors only, alone or in
 * plain objects and lists: a text, or another kind of object, is printed as it is.
 */

const whole = () => process.env.NODE_ENV === "development";

/** On an error made here: its message holds no value. By name, two bundles share it. */
const CUT = Symbol.for("binivol.cut");

/** A new error: no message, no cause and no field of the first one. */
export function withoutValues(error: unknown, place: string): Error {
  const cut = new Error(`Erreur non prévue, ${place} : ${errorKind(error)}`);
  cut.stack = [`Error: ${cut.message}`, ...errorFrames(error)].join("\n");
  // Not enumerable: never printed.
  return Object.defineProperty(cut, CUT, { value: true });
}

/** At the end of a `catch`. Next's own errors (redirect, not found, dynamic) pass untouched. */
export function rethrowUnexpected(error: unknown, place: string): never {
  unstable_rethrow(error);
  throw whole() ? error : withoutValues(error, place);
}

const MAX_DEPTH = 4;

function printable(value: unknown, depth = 0): unknown {
  if (value instanceof Error) {
    const { digest } = value as { digest?: unknown };
    // The reference shown on the error page, to find this line again.
    const reference =
      typeof digest === "string" && /^[\w@]+$/.test(digest) ? `, Référence ${digest}` : "";
    const what = CUT in value ? value.message : errorKind(value);
    return [`[binivol] ${what}${reference}`, ...errorFrames(value)].join("\n");
  }
  if (typeof value !== "object" || value === null) return value;
  if (depth === MAX_DEPTH) return "…";
  if (Array.isArray(value)) return value.map((v) => printable(v, depth + 1));
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, printable(v, depth + 1)]));
}

/** Reading a value may run its own code (a getter): that must never stop the log, nor speak. */
function safely(value: unknown): unknown {
  try {
    return printable(value);
  } catch {
    return "[binivol] valeur illisible";
  }
}

const GUARDED = Symbol.for("binivol.console");

type Print = ((...args: unknown[]) => void) & { [GUARDED]?: true };

/** Called once when the server starts, before any request (`instrumentation.ts`). */
export function guardConsole(): void {
  if (whole()) return;
  const levels = console as unknown as Record<string, Print>;
  for (const level of ["error", "warn", "log", "info", "debug"]) {
    const print = levels[level];
    if (!print || print[GUARDED]) continue;
    const guarded = (...args: unknown[]) => {
      print(...args.map(safely));
    };
    levels[level] = Object.assign(guarded, { [GUARDED]: true as const });
  }
}
