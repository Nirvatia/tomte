import { derived, get, type Readable } from "svelte/store";
import type { TreeFilterSettings } from "../types";
import { DEFAULT_TREE_FILTER } from "../types";
import type { TreeNode } from "../utils/projectTree";
import {
  buildTreeMatcher,
  collectFilteredPaths,
  parseGitignore,
} from "../utils/treeFilter";

type FilterResult = {
  excluded: Set<string>;
  blocked: Map<string, string>;
  failures: string[];
};
type FilterState = FilterResult & { ready?: Promise<FilterResult> };
type Patterns = Map<TreeNode, string[] | null>;
// A refresh replaces the node array. Sharing the read also covers one-shot
// consumers (export without a mounted UI) and rapid consecutive exports.
const cache = new WeakMap<
  TreeNode[],
  { promise: Promise<Patterns>; value?: Patterns }
>();
async function load(files: TreeNode[]): Promise<Patterns> {
  const { readTreeFileContent } = await import("../utils/projectTree");
  const patterns: Patterns = new Map();
  await Promise.all(
    files.map(async (file) => {
      try {
        const text = await readTreeFileContent(file);
        patterns.set(file, text === null ? null : parseGitignore(text));
      } catch {
        patterns.set(file, null);
      }
    }),
  );
  return patterns;
}
export function createTreeFilters(
  nodes: Readable<TreeNode[]>,
  settings: Readable<TreeFilterSettings | undefined>,
) {
  return derived<[typeof nodes, typeof settings], FilterState>(
    [nodes, settings],
    ([tree, filter], set) => {
      const roots = [
        { prefix: "", children: tree.filter((n) => !n.sourceKey) },
        ...tree
          .filter((n) => n.sourceKey)
          .map((n) => ({ prefix: n.path + "/", children: n.children })),
      ];
      const groups = roots.map((r) => ({
        ...r,
        file: (filter ?? DEFAULT_TREE_FILTER).useGitignore
          ? r.children.find((f) => f.type === "file" && f.name === ".gitignore")
          : undefined,
      }));
      function apply(patterns: Patterns): FilterResult {
        const excluded = new Set<string>(),
          blocked = new Map<string, string>(),
          failures: string[] = [];
        for (const { prefix, children, file } of groups) {
          const rules = file ? patterns.get(file) : [];
          const matcher = buildTreeMatcher(filter, rules ?? []);
          const paths = collectFilteredPaths(children, (path, dir) =>
            !rules ? "exclude" : matcher(path.slice(prefix.length), dir),
          );
          if (file && rules === null) failures.push(file.path);
          for (const path of paths) {
            excluded.add(path);
            if (file && rules === null) blocked.set(path, file.path);
          }
        }
        return { excluded, blocked, failures };
      }
      const files = groups.flatMap((g) => (g.file ? [g.file] : []));
      if (!files.length) {
        set(apply(new Map()));
        return;
      }
      let entry = cache.get(tree);
      if (!entry) {
        const read = { promise: load(files) } as {
          promise: Promise<Patterns>;
          value?: Patterns;
        };
        cache.set(tree, read);
        read.promise.then((p) => (read.value = p));
        entry = read;
      }
      if (entry.value) {
        set(apply(entry.value));
        return;
      }
      let stale = false;
      const ready = entry.promise.then(apply);
      set({ ...apply(new Map()), ready });
      ready.then((value) => {
        if (!stale) set(value);
      });
      return () => {
        stale = true;
      };
    },
  );
}
export async function awaitFilters(store: Readable<FilterState>) {
  const state = get(store);
  return state.ready ?? state;
}
