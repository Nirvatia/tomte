import type { Node } from "web-tree-sitter";
import type { Indexed } from "./symbols";

export interface References {
  imports: {
    spec: string;
    line: number;
    inferred: boolean;
    dynamic?: boolean;
  }[];
  calls: { name: string; line: number }[];
}

// Вызывается до освобождения дерева. Храним только строки и номера строк.
export function collectReferences(root: Node, refs: References) {
  for (const n of root.descendantsOfType([
    "import_statement",
    "export_statement",
    "call_expression",
    "import_require_clause",
  ])) {
    if (n.isMissing) continue;
    const line = n.startPosition.row + 1;
    let source = n.childForFieldName("source");
    let inferred = false;
    if (n.type === "call_expression") {
      const fn = n.childForFieldName("function");
      if (!fn) continue;
      if (
        fn.type !== "import" &&
        !(fn.type === "identifier" && fn.text === "require")
      ) {
        const name =
          fn.type === "identifier"
            ? fn.text
            : fn.childForFieldName("property")?.text;
        if (name) refs.calls.push({ name, line });
        continue;
      }
      // require может быть переопределён локально.
      inferred = fn.type === "identifier";
      source =
        n
          .childForFieldName("arguments")
          ?.namedChildren.find((c) => c.type !== "comment") ?? null;
      if (
        source &&
        source.type !== "string" &&
        source.type !== "template_string"
      ) {
        refs.imports.push({
          spec: source.text.slice(0, 120),
          line,
          inferred: true,
          dynamic: true,
        });
        continue;
      }
    }
    if (
      !source ||
      source.hasError ||
      !["string", "template_string"].includes(source.type)
    )
      continue;
    const dynamic = source.namedChildren.some(
      (c) => c.type === "template_substitution",
    );
    refs.imports.push({
      spec: source.text.slice(1, -1),
      line,
      inferred: inferred || dynamic,
      dynamic,
    });
  }
}

export interface Edge {
  from: string;
  to: string;
  line: number;
  resolved: boolean;
  inferred: boolean;
}

const extensions = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".cts",
  ".mjs",
  ".cjs",
];
function resolve(file: Indexed, spec: string, names: Map<string, string>) {
  if (!/^\.{1,2}(\/|$)/.test(spec)) return;
  const root = file.root ?? "";
  const parts = file.path.slice(root.length).split("/").slice(0, -1);
  for (const p of spec.split("/")) {
    if (p === "..") {
      if (!parts.length) return;
      parts.pop();
    } else if (p && p !== ".") parts.push(p);
  }
  const stem = root + parts.join("/");
  const candidates = [stem];
  if (/\.[cm]?jsx?$/.test(stem)) {
    candidates.push(stem.replace(/js(x?)$/, "ts$1"));
    if (stem.endsWith(".js")) candidates.push(stem.slice(0, -3) + ".tsx");
  } else {
    candidates.push(
      ...extensions.map((ext) => stem + ext),
      ...extensions.map(
        (ext) => (parts.length ? stem + "/" : root) + "index" + ext,
      ),
    );
  }
  return candidates.find((path) => names.get(path) === root);
}
export function dependencies(files: Indexed[]) {
  const names = new Map(files.map((f) => [f.path, f.root ?? ""]));
  const links: Edge[] = [];
  for (const file of files) {
    for (const { spec, line, inferred, dynamic } of file.references?.imports ??
      []) {
      const target = dynamic ? undefined : resolve(file, spec, names);
      links.push({
        from: file.path,
        to: target ?? spec,
        line,
        resolved: !!target,
        inferred,
      });
    }
  }
  return links;
}

export function traverse(
  edges: Edge[],
  start: string,
  reverse: boolean,
  depth: number,
) {
  const adjacent = new Map<string, string[]>();
  for (const link of edges) {
    if (!link.resolved) continue;
    const source = reverse ? link.to : link.from;
    const list = adjacent.get(source) ?? [];
    list.push(reverse ? link.from : link.to);
    adjacent.set(source, list);
  }
  const seen = new Set([start]);
  const queue = [{ path: start, depth: 0 }];
  for (const row of queue) {
    if (row.depth >= depth) continue;
    for (const next of adjacent.get(row.path) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push({ path: next, depth: row.depth + 1 });
    }
  }
  return queue;
}
