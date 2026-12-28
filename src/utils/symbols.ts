import { estimateTokens } from "./tokens";
import { writable } from "svelte/store";
import { readTreeFileContent, type TreeNode } from "./projectTree";
import { signatures, canOutline } from "./codeMap";
export interface SymbolInfo {
  line: number;
  end: number;
  label: string;
  depth?: number;
  cost?: number;
}
import type { References } from "./dependencies";
export interface Indexed {
  root?: string;
  references?: References;
  path: string;
  text: string;
  symbols: SymbolInfo[];
}
export const codeIndex = writable<Indexed[]>([]);
// Снимки File неизменяемы. Для живых дескрипторов чтение повторяется.
const indexCache = new WeakMap<
  TreeNode,
  {
    ref: TreeNode["fileRef"];
    revision?: string;
    value: Promise<Indexed | null>;
  }
>();
export function inspectNode(node: TreeNode): Promise<Indexed | null> {
  const cacheable =
    node.fileRef instanceof File ||
    (!node.fileRef && !!node.githubRef && !!node.revision);
  if (!cacheable) return buildIndex(node);
  const last = indexCache.get(node);
  if (last && last.ref === node.fileRef && last.revision === node.revision)
    return last.value;
  const value = buildIndex(node);
  indexCache.set(node, { ref: node.fileRef, revision: node.revision, value });
  const clear = () => {
    if (indexCache.get(node)?.value === value) indexCache.delete(node);
  };
  value.then((file) => {
    if (!file) clear();
  }, clear);
  return value;
}
async function buildIndex(node: TreeNode): Promise<Indexed | null> {
  const text = await readTreeFileContent(node);
  if (text === null || text.includes("\0")) return null;
  const references: References | undefined = /\.[cm]?[jt]sx?$/i.test(node.name)
    ? { imports: [], calls: [] }
    : undefined;
  const ends: number[] = [];
  const lines = canOutline(node.name)
    ? await signatures(node.path, text, ends, references)
    : [];
  const stack: number[] = [];
  const raw = text.split("\n");
  const prefix = [0];
  for (const line of raw) prefix.push(prefix.at(-1)! + estimateTokens(line));
  const symbols = lines.map((s, i) => {
    const line = Number(s.match(/^L(\d+)/)?.[1] ?? 1);
    const end = ends[i] ?? line;
    while (stack.length && stack.at(-1)! < end) stack.pop();
    const depth = stack.length;
    if (end > line) stack.push(end);
    return {
      line,
      end,
      depth,
      cost: (prefix[end] ?? 0) - (prefix[line - 1] ?? 0),
      label: s.replace(/^L\d+ /, ""),
    };
  });
  return {
    path: node.path,
    text,
    symbols,
    references,
    root: node.remotePath ? node.path.slice(0, -node.remotePath.length) : "",
  };
}
import type { Rule } from "../types";
import { fingerprint, normalize } from "./rules";

export function invalidRange(file: Indexed, rule?: Rule) {
  if (rule?.mode !== "range") return false;
  const count = file.text.split("\n").length;
  return (
    !!(rule.fingerprint && rule.fingerprint !== fingerprint(file.text)) ||
    !rule.ranges?.length ||
    rule.ranges.some(
      ([a, b]) =>
        !Number.isSafeInteger(a) ||
        !Number.isSafeInteger(b) ||
        a < 1 ||
        b < a ||
        b > count,
    )
  );
}
function fullText(f: Indexed, omitted: Set<string>, rule?: Rule) {
  const lines = f.text.split("\n");
  const visible = new Uint8Array(lines.length);
  if (rule?.mode === "range") {
    if (invalidRange(f, rule)) return "";
    for (const [a, b] of normalize(rule.ranges!)) visible.fill(1, a - 1, b);
  } else visible.fill(1);
  for (const s of f.symbols)
    if (omitted.has(f.path + ":" + s.line + s.label))
      visible.fill(0, s.line - 1, s.end);
  const parts: string[] = [];
  for (let i = 0; i < lines.length;) {
    if (!visible[i]) {
      i++;
      continue;
    }
    const start = i;
    while (visible[i]) i++;
    const label =
      rule?.mode === "range" ? "L" + (start + 1) + "–" + i + "\n" : "";
    parts.push(label + lines.slice(start, i).join("\n"));
  }
  const text = parts.join("\n…\n");
  return rule?.compactText && /\.txt$/i.test(f.path)
    ? text.replace(/(\r?\n)(?:[ \t]*\r?\n){2,}/g, "$1$1")
    : text;
}
export function outline(
  files: Indexed[],
  level: string,
  omitted: string[],
  rules: Record<string, Rule> = {},
) {
  const hidden = new Set(omitted);
  return files
    .map((f) => {
      if (level === "tree") return f.path;
      if (level === "full") {
        const rule = rules[f.path];
        if (rule?.mode === "path") return f.path;
        if (rule?.mode !== "signature")
          return f.path + "\n" + fullText(f, hidden, rule);
      }
      const docs =
        level === "docs"
          ? f.text
              .split("\n")
              .filter((l) => /^\s*(import |\/\/\/|\/\*\*|\* )/.test(l))
              .join("\n")
          : "";
      return [
        f.path,
        docs,
        ...f.symbols
          .filter((s) => !hidden.has(f.path + ":" + s.line + s.label))
          .map(
            (s) =>
              "  ".repeat(1 + (s.depth ?? 0)) +
              "L" +
              s.line +
              " " +
              (level === "names" ? s.label.split(/[({:]/)[0] : s.label),
          ),
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}
