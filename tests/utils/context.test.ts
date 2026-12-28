// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { optimizeContext, applySuggestions } from "../../src/utils/optimize";
import { inspectNode } from "../../src/utils/symbols";
import { get } from "svelte/store";
import { buildBackup, parseBackup } from "../../src/utils/backup";
import { assemble } from "../../src/utils/export/assembly";
import { normalize, renderSource, fingerprint } from "../../src/utils/rules";
import {
  activeFileId,
  activeProject,
  patchContext,
  promptContext,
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
  duplicatePromptFile,
} from "../../src/utils/projectActions";
it("isolates selection, persistence, duplication and archive IDs", async () => {
  const p = createEmptyProject("test");
  p.attachments = [
    { id: "old", name: "file.txt", type: "text", content: "hello", size: 5 },
  ];
  await saveProject(p);
  applyProjectToStores(p);
  patchContext({ ids: ["old"], paths: ["src/x", "src/y"], reserve: [1, 2, 3] });
  const second = await createPromptFile("B");
  expect(get(promptContext).ids).toEqual([]);
  patchContext({ paths: ["src/z"] });
  await activatePromptFile(p.files[0].id);
  expect(get(promptContext).ids).toEqual(["old"]);
  await duplicatePromptFile(get(activeFileId)!);
  expect(get(promptContext).paths).toEqual(["src/x", "src/y"]);
  await activatePromptFile(second!);
  expect(get(promptContext).paths).toEqual(["src/z"]);
  const restored = parseBackup(buildBackup((await loadProject(p.id))!));
  expect(restored.attachments[0].id).not.toBe("old");
  expect(restored.files[0].context?.ids).toEqual([restored.attachments[0].id]);
  expect(restored.files[2].context?.paths).toEqual(["src/z"]);
});
it("reports missing sources, variables, broken references and masks only output", async () => {
  const p = createEmptyProject();
  p.attachments = [
    {
      id: "1",
      name: ".env",
      content: "PASSWORD=secret123",
      type: "text",
      size: 20,
    },
  ];
  activeProject.set(p);
  const ctx = { paths: ["none"], ids: ["1"] };
  const result = await assemble(
    "<p>{{name}} [FILE_7] sk-ABCDEFGHIJKLMN</p>",
    "md",
    ctx,
    true,
  );
  expect(result.issues.some((i) => i.fatal)).toBe(true);
  expect(result.issues.some((i) => i.text.includes("name"))).toBe(true);
  expect(result.issues.some((i) => i.text.includes("FILE_7"))).toBe(true);
  expect(result.markdown).not.toContain("secret123");
  expect(result.markdown).not.toContain("ABCDEFGHIJKLMN");
  expect(p.attachments[0].content).toContain("secret123");
});
it("combines ranges, detects changed files and never silently falls back to full code", async () => {
  expect(
    normalize([
      [4, 2],
      [1, 3],
      [7, 7],
    ]),
  ).toEqual([
    [1, 4],
    [7, 7],
  ]);
  const rule = {
    mode: "range" as const,
    ranges: [[2, 2]],
    fingerprint: fingerprint("x\ny"),
  };
  expect(await renderSource("a", "x\ny", rule)).toBe("L2–2\ny");
  await expect(renderSource("a", "x\nz", rule)).rejects.toThrow();
  await expect(
    renderSource("a.txt", "private", { mode: "signature" }),
  ).rejects.toThrow();
});
it("reconciles independent writes in multiple open copies", async () => {
  const p = createEmptyProject();
  await saveProject(p);
  const a = (await loadProject(p.id))!,
    b = (await loadProject(p.id))!;
  a.files = [{ ...a.files[0], content: "changed" }];
  b.files = [{ ...b.files[0], context: { ids: [], paths: ["other"] } }];
  await saveProject(a, {});
  await saveProject(b, {});
  const saved = (await loadProject(p.id))!;
  expect(saved.files).toHaveLength(1);
  expect(saved.files[0].context?.paths).toEqual(["other"]);
  expect(saved.files[0].content).toBe("changed");
});
it("relocates moved snippets without keeping a second copy of the code", async () => {
  const { anchors, relocate } = await import("../../src/utils/rules");
  const text = "line 1\nline 2\nline 3";
  const ranges = [[1, 2]];
  const rule = {
    mode: "range" as const,
    ranges,
    anchors: anchors(text, ranges),
  };
  expect(relocate("new\n" + text, rule)).toEqual([[2, 3]]);
  expect(relocate(text + "\n" + text, rule)).toEqual([
    [1, 2],
    [4, 5],
  ]);
});
it("redacts a token split by formatting, including the link destination", async () => {
  const a = await assemble(
    '<p>sk-ABC<b>DEFGHIJKLMN</b></p><p><a href="https://example.org/?token=example123">Link</a></p>',
    "md",
    { paths: [], ids: [] },
    true,
  );
  expect(a.markdown).not.toMatch(/HIJKLMN|example123/);
  expect(a.markdown).toContain("••••");
});

import { validateContext } from "../../src/types";
it("validates nested context settings before importing external data", () => {
  const base = { paths: ["app.js"], ids: [] };
  expect(() => validateContext({ ...base, reserve: [2, -1, 4] })).toThrow();
  expect(() =>
    validateContext({
      ...base,
      rules: { "app.js": { mode: "range", ranges: [[0, 2]] } },
    }),
  ).toThrow();
  expect(() =>
    validateContext({ ...base, paths: ["app.js", "app.js"] }),
  ).toThrow();
});
it("only compacts repeated empty lines in plain text with explicit opt-in", async () => {
  const text = "1\r\n\r\n\r\n\r\n2";
  expect(await renderSource("a.txt", text)).toBe(text);
  expect(
    await renderSource("a.txt", text, { mode: "full", compactText: true }),
  ).toBe("1\r\n\r\n2");
  expect(
    await renderSource("a.ts", text, { mode: "full", compactText: true }),
  ).toBe(text);
});

it("keeps all ranges of inline source references and fails closed on malformed ones", async () => {
  const p = createEmptyProject();
  const name = "sample.txt";
  p.projectTreeSource = {
    rootName: "demo",
    fileCount: 1,
    nodes: [
      {
        name,
        path: name,
        type: "file",
        children: [],
        fileRef: new File(["one\ntwo\nthree\nfour"], name),
      },
    ],
  };
  activeProject.set(p);
  const ref = (lines: string) =>
    '<span data-source="true" path="sample.txt" mode="range" lines="' +
    lines +
    '">ref</span>';
  const a = await assemble(ref("1-1,3-3") + ref("3-4"), "md", {
    paths: [],
    ids: [],
  });
  expect(a.files).toHaveLength(1);
  expect(a.files[0].content).toBe("L1–1\none\n…\nL3–4\nthree\nfour");
  const invalid = await assemble(ref("0-0"), "md", { paths: [], ids: [] });
  expect(invalid.files).toHaveLength(0);
  expect(invalid.issues.some((i) => i.fatal)).toBe(true);
});

it("keeps additional GitHub credentials isolated by project and repository", async () => {
  const { keepRepoAccess, clearRepoAccess, resolveGithubToken } =
    await import("../../src/utils/github");
  const p = createEmptyProject();
  const config = {
    owner: "me",
    repo: "one",
    branch: "main",
    token: "test-first",
  };
  p.githubConfig = { ...config, repo: "two", token: "test-second" };
  activeProject.set(p);
  keepRepoAccess(p.id, config);
  expect(resolveGithubToken(config)).toBe("test-first");
  expect(resolveGithubToken(p.githubConfig)).toBe("test-second");
  expect(resolveGithubToken({ ...config, owner: "other" })).toBeUndefined();
  activeProject.set({ ...p, id: "unrelated" });
  expect(resolveGithubToken(config)).toBeUndefined();
  activeProject.set(p);
  clearRepoAccess(p.id);
  expect(resolveGithubToken(config)).toBeUndefined();
});

it("offers actions for a broken link and a missing variable", async () => {
  const result = await assemble("<p>[FILE_999] {{review}}</p>", "md", {
    paths: [],
    ids: [],
  });
  expect(result.issues.some((i) => i.search === "FILE_999")).toBe(true);
  expect(result.issues.some((i) => i.variable)).toBe(true);
});

it("offers inline sources and unreferenced attachments only with opt-in", async () => {
  const p = createEmptyProject();
  p.attachments = ["keep.txt", "extra.txt"].map((name, i) => ({
    name,
    id: "id" + i,
    type: "text",
    content: name.repeat(50),
    size: 400,
    refNumber: i + 1,
  }));
  p.projectTreeSource = {
    rootName: "demo",
    fileCount: 1,
    nodes: [
      {
        name: "ref.txt",
        path: "ref.txt",
        type: "file",
        children: [],
        fileRef: new File(["abc".repeat(75)], "ref.txt"),
      },
    ],
  };
  activeProject.set(p);
  const html =
    '<p>[<strong>FILE_1</strong>] <span data-source="true" path="ref.txt" mode="full">@ref</span></p>';
  const ctx = { paths: [], ids: ["id0", "id1"] };
  const options = {
    limit: 1,
    origin: "legacy",
    allowExclude: true,
    reduceTests: true,
    signature: true,
    compactText: false,
    includeExtras: false,
  };
  const signal = new AbortController().signal;
  expect(
    (await optimizeContext(ctx, html, options, signal)).choices,
  ).toHaveLength(0);
  const plan = await optimizeContext(
    ctx,
    html,
    { ...options, includeExtras: true },
    signal,
  );
  expect(plan.choices.map((c) => c.path).sort()).toEqual([
    "extra.txt",
    "ref.txt",
  ]);
  expect(plan.candidate.ids).toEqual(["id0"]);
  expect(ctx.ids).toEqual(["id0", "id1"]);
  expect(applySuggestions(ctx, plan.choices, "legacy")).toEqual(plan.candidate);
  expect(plan.result.used).toBe(
    (await assemble(html, "md", plan.candidate)).used,
  );
});

it("reuses an immutable index until its file changes", async () => {
  const file = new File(["before"], "a.txt");
  const spy = vi.spyOn(file, "text");
  const node = {
    name: "a.txt",
    type: "file" as const,
    path: "a.txt",
    children: [],
    fileRef: file,
  };
  const [a, b] = await Promise.all([inspectNode(node), inspectNode(node)]);
  expect(spy).toHaveBeenCalledOnce();
  expect(a).toBe(b);
  node.fileRef = new File(["after"], "a.txt");
  expect((await inspectNode(node))?.text).toBe("after");
});
