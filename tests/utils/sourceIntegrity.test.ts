// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { get } from "svelte/store";
import { it, expect, beforeEach } from "vitest";
import {
  activeProject,
  activeFileId,
  patchContext,
  promptContext,
  selectedProjectFiles,
  selectedProjectFilePaths,
} from "../../src/stores";
import {
  createEmptyProject,
  saveProject,
  loadProject,
} from "../../src/utils/projectDb";
import {
  applyProjectToStores,
  createPromptFile,
  activatePromptFile,
  clearProjectTreeSource,
  setProjectTreeSource,
} from "../../src/utils/projectActions";
import { assemble } from "../../src/utils/export/assembly";
import { buildBackup, parseBackup } from "../../src/utils/backup";
import { coverage } from "../../src/utils/mapCoverage";
import { resolveSources } from "../../src/utils/export/assembly";
import { treeOrigin } from "../../src/stores";
import { outline } from "../../src/utils/symbols";
import { include } from "../../src/utils/rules";
import type { ProjectTreeSource } from "../../src/types";

function root(
  rootName = "A",
  files: Record<string, string> = { "main.js": "original" },
): ProjectTreeSource {
  return {
    rootName,
    fileCount: Object.keys(files).length,
    nodes: Object.entries(files).map(([name, value]) => ({
      name,
      path: name,
      type: "file",
      children: [],
      fileRef: new File([value], name),
    })),
  };
}
beforeEach(async () => {
  const p = createEmptyProject();
  await saveProject(p);
  applyProjectToStores(p);
});
it("awaits root and secondary .gitignore without rendering a sidebar", async () => {
  const source = root("demo", {
    ".gitignore": "private.txt\n",
    "private.txt": "LOCAL-ONLY",
    "ok.js": "allowed",
  });
  source.nodes.push({
    name: "sub",
    sourceKey: "sub",
    path: "@sub",
    type: "directory",
    children: root("sub", {
      ".gitignore": "*.js",
      "inner.js": "SECOND",
      "keep.txt": "ok",
    }).nodes.map((n) => ({ ...n, path: "@sub/" + n.name })),
  });
  await setProjectTreeSource(source);
  selectedProjectFiles.set([
    "private.txt",
    "ok.js",
    "@sub/inner.js",
    "@sub/keep.txt",
  ]);
  const r = await assemble("<p>Test</p>");
  expect(r.files.map((f) => f.name)).toEqual(["ok.js", "@sub/keep.txt"]);
  expect(r.issues.map((i) => i.path)).toEqual(["private.txt", "@sub/inner.js"]);
  expect(r.markdown).not.toMatch(/LOCAL-ONLY|SECOND/);
});
it("does not interpret an unreadable .gitignore as an empty one", async () => {
  const source = root("demo", { ".gitignore": "", other: "not safe" });
  delete source.nodes[0].fileRef;
  await setProjectTreeSource(source);
  selectedProjectFiles.set(["other"]);
  const r = await assemble("");
  expect(r.files).toHaveLength(0);
  expect(r.issues.some((i) => i.fatal && i.text.includes(".gitignore"))).toBe(
    true,
  );
});
it("keeps disconnected choices out of unrelated roots, including inactive prompts and backups", async () => {
  await setProjectTreeSource(root());
  const original = get(activeFileId)!;
  selectedProjectFiles.set(["main.js"]);
  await createPromptFile("B");
  selectedProjectFiles.set(["main.js"]);
  await clearProjectTreeSource();
  await setProjectTreeSource(root("B", { "main.js": "UNRELATED" }));
  await activatePromptFile(original);
  expect(get(selectedProjectFilePaths).has("main.js")).toBe(false);
  const result = await assemble("<p>X</p>");
  expect(result.markdown).not.toContain("UNRELATED");
  expect(result.issues.some((i) => i.fatal && i.path === "main.js")).toBe(true);
  expect(get(promptContext).paths).toEqual(["main.js"]);
  const live = get(activeProject)!;
  const saved = (await loadProject(get(activeProject)!.id))!;
  const restored = parseBackup(buildBackup(saved));
  applyProjectToStores(restored);
  expect(get(selectedProjectFilePaths).has("main.js")).toBe(false);
  applyProjectToStores(live);
  include(["main.js"], "full");
  expect((await assemble("")).markdown).toContain("UNRELATED");
});
it("does not silently suppress excluded inline references", async () => {
  await setProjectTreeSource(root());
  patchContext({ rules: { "main.js": { mode: "exclude" } } });
  const r = await assemble(
    '<span data-source="true" path="main.js" mode="full">@main.js</span>',
  );
  expect(r.issues.some((i) => i.path === "main.js")).toBe(true);
  expect(r.files).toHaveLength(0);
});
it("honors omitted symbols in full code, including multiline declarations", () => {
  const file = {
    path: "a.js",
    text: "A\nB\nC\nD",
    symbols: [{ line: 2, end: 3, label: "omit" }],
  };
  const content = outline([file], "full", ["a.js:2omit"]);
  expect(content).toContain("A");
  expect(content).toContain("D");
  expect(content).not.toMatch(/[BC]/);
});

it("keeps a valid source identity and scope across ZIP, and blocks an old @ after reconnection with no active prompt", async () => {
  await setProjectTreeSource(root());
  const id = get(treeOrigin);
  const ref =
    '<span data-source="true" path="main.js" mode="full" data-origin="' +
    id +
    '">@main.js</span>';
  selectedProjectFiles.set(["main.js"]);
  patchContext({
    treeScope: "selected",
    map: { folder: "", level: "full", omitted: [], selected: false },
  });
  const restored = parseBackup(buildBackup(get(activeProject)!));
  expect(restored.projectTreeSource?.sourceId).toBe(id);
  expect(restored.files[0].context?.origins?.["main.js"]).toBe(id);
  expect(restored.files[0].context?.treeScope).toBe("selected");
  const first = get(activeFileId)!;
  activeFileId.set(null);
  await clearProjectTreeSource();
  await setProjectTreeSource(root("A", { "main.js": "DIFFERENT" }));
  await activatePromptFile(first);
  expect(get(promptContext).map).toBeUndefined();
  selectedProjectFiles.set([]);
  const r = await assemble(ref);
  expect(r.issues.some((i) => i.fatal && i.path === "main.js")).toBe(true);
  expect(r.markdown).not.toContain("DIFFERENT");
});
it("respects ranges in full maps, rejects stale snapshots, and retains the original HTML in the editor", async () => {
  const file = { path: "main.js", text: "first\nkeep\nthird", symbols: [] };
  await setProjectTreeSource(root("A", { [file.path]: file.text }));
  include([file.path], "range", [[2, 2]], file.text);
  const block = document.createElement("pre");
  block.setAttribute("data-map", "true");
  block.textContent = outline([file], "full", [], get(promptContext).rules);
  const s = resolveSources(document, get(promptContext));
  block.setAttribute("data-coverage", coverage([file], true, s));
  const html = block.outerHTML;
  const result = await assemble(html);
  expect(result.issues).toEqual([]);
  expect(result.markdown.match(/keep/g)).toHaveLength(1);
  expect(result.markdown).not.toMatch(/first|third/);
  include([file.path], "exclude");
  const stale = await assemble(html);
  expect(stale.issues.some((i) => i.fatal)).toBe(true);
  expect(stale.markdown).not.toContain("keep");
  expect(block.outerHTML).toEqual(html);
});
it("never silently exports an unmapped legacy block", async () => {
  const result = await assemble(
    '<pre data-map="true">DATABASE_URL=mock-db-url</pre>',
  );
  expect(result.issues.some((i) => i.fatal)).toBe(true);
  expect(result.markdown).not.toContain("mock-db-url");
});
