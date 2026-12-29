import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/** A text written in a source file, with the line where it starts. */
export interface UiText {
  file: string;
  line: number;
  text: string;
}

/** `${…}` parts of a template are replaced by this mark, so a sentence stays whole. */
const PLACEHOLDER = "…";

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Strings that name a module, not a text: imports, exports, `import()`, `import("…")` types. */
function isModuleName(node: ts.Node): boolean {
  const { parent } = node;
  return (
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isExternalModuleReference(parent) ||
    (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) ||
    (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword)
  );
}

/** Reads the strings, templates and JSX texts of one TypeScript source, never its comments. */
export function uiTextsOf(file: string, source: string): UiText[] {
  const tree = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: UiText[] = [];
  const add = (node: ts.Node, raw: string) => {
    const text = squash(raw);
    if (text === "") return;
    // JSX text starts with the line break and the indentation before the words.
    const lead = ts.isJsxText(node) ? raw.length - raw.trimStart().length : 0;
    const position = ts.isJsxText(node) ? node.pos + lead : node.getStart(tree);
    found.push({ file, line: tree.getLineAndCharacterOfPosition(position).line + 1, text });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (!isModuleName(node)) add(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      add(
        node,
        node.head.text + node.templateSpans.map((s) => PLACEHOLDER + s.literal.text).join(""),
      );
    } else if (ts.isJsxText(node)) {
      add(node, node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

/** Same, for files on disk. A Markdown file (user guides) is read line by line. */
export function collectUiTexts(files: string[]): UiText[] {
  return files.flatMap((file) => {
    const source = readFileSync(file, "utf8");
    if (!file.endsWith(".md")) return uiTextsOf(file, source);
    return source
      .split("\n")
      .map((line, i) => ({ file, line: i + 1, text: squash(line) }))
      .filter((t) => t.text !== "");
  });
}

/** Every `.ts`, `.tsx` and `.md` file under a folder, tests and generated code left out. */
export function uiSourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|md)$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !/\.test\.tsx?$|[\\/](generated|test|__tests__)[\\/]/.test(file))
    .sort();
}
