import { readdirSync } from "node:fs";
import path from "node:path";

/** URLs served by the signed-in app: route groups, in parentheses, are not part of them. */
export function appRoutes(): string[] {
  const root = path.resolve(process.cwd(), "src/app/(app)");
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "page.tsx")
    .map((file) => {
      const segments = path.dirname(file).split(path.sep);
      return `/${segments.filter((s) => s !== "." && !/^\(.*\)$/.test(s)).join("/")}`;
    });
}
