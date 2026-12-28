// @vitest-environment node
import { beforeAll, afterAll, it, expect } from "vitest";
import { Parser, Language } from "web-tree-sitter";
import {
  collectReferences,
  dependencies,
  traverse,
  type References,
} from "../../src/utils/dependencies";

let parser: Parser;
beforeAll(async () => {
  await Parser.init();
  parser = new Parser();
  parser.setLanguage(
    await Language.load("static/wasm/tree-sitter-typescript.wasm"),
  );
});
afterAll(() => parser?.delete());

function index(path: string, text = "", root = "") {
  const tree = parser.parse(text)!;
  const references: References = { imports: [], calls: [] };
  try {
    collectReferences(tree.rootNode, references);
  } finally {
    tree.delete();
  }
  return { path, text, root, symbols: [], references };
}
it("resolves relative imports without following cycles or guessing package names", () => {
  const edges = dependencies([
    index("src/a.ts", 'import "./b"\nimport "pkg"'),
    index("src/b.ts", 'export {x} from "./a"'),
  ]);
  expect(traverse(edges, "src/a.ts", false, 10).map((f) => f.path)).toEqual([
    "src/a.ts",
    "src/b.ts",
  ]);
  expect(edges.filter((e) => !e.resolved).map((e) => e.to)).toEqual(["pkg"]);
});

it("ignores comments and strings, tracks each import and distinguishes require", () => {
  const entry = index(
    "app.ts",
    [
      '// require("./comment")',
      "const s = 'require(\"./string\")';",
      'import "./a"; import type {B} from "./b.js"; export * from "./pkg";',
      'const v = require( /* ok */ "./d" ); import("./async");',
      "function run() { api.send (); run(); } // send()",
      'import(path); import("./" + dynamic);',
    ].join("\n"),
  );
  const edges = dependencies([
    entry,
    ...["a.ts", "b.ts", "pkg/index.ts", "d.cjs", "async.mts"].map((path) =>
      index(path),
    ),
  ]);
  expect(
    edges.filter((e) => e.resolved).map((e) => [e.to, e.line, e.inferred]),
  ).toEqual([
    ["a.ts", 3, false],
    ["b.ts", 3, false],
    ["pkg/index.ts", 3, false],
    ["d.cjs", 4, true],
    ["async.mts", 4, false],
  ]);
  expect(edges.filter((e) => !e.resolved)).toHaveLength(2);
  expect(entry.references.calls).toEqual([
    { name: "send", line: 5 },
    { name: "run", line: 5 },
  ]);
});

it("limits relative paths to their own source in both directions", () => {
  const edges = dependencies([
    index("src/b.ts", 'import "../@second/base"'),
    index("@second/base.js", 'import "../src/b"; import "./src/b"', "@second/"),
    index("@second/src/b.ts", 'export * from "../base"', "@second/"),
  ]);
  expect(edges.map((e) => e.resolved)).toEqual([false, false, true, true]);
  expect(
    traverse(edges, "@second/base.js", true, 4).map((r) => r.path),
  ).toEqual(["@second/base.js", "@second/src/b.ts"]);
});
