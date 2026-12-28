import { it, expect, vi } from "vitest";
import { extractFilesFromMarkdown } from "../../src/utils/extractor";
import { findVariables, substituteVariables } from "../../src/utils/templates";
import {
  getCachedTreeTokens,
  loadTreeFileTokens,
  resetTreeTokenCache,
} from "../../src/utils/tokens";
import { fetchGithubTree } from "../../src/utils/github";
import { htmlToMarkdown } from "../../src/utils/export/md";
import { validateExportLimits } from "../../src/utils/export/limits";
import { parseList } from "../../src/lib/tiptap/lists";

it("не изменяет кавычки и отступы внутри блока кода", () => {
  const code = '    const msg = "“Привет”";\r\n    return msg;  ';
  const fence = String.fromCharCode(96).repeat(3);
  const md = [
    "FILE: тест.ts",
    fence + "ts",
    code,
    fence,
    "FILE: заметки.txt",
    fence,
    "123",
    fence,
    fence + "js",
    "other",
    fence,
  ].join("\r\n");
  expect(extractFilesFromMarkdown(md).map((f) => [f.name, f.code])).toEqual([
    ["тест.ts", code],
    ["заметки.txt", "123"],
    ["file_3.js", "other"],
  ]);
});
it("переменные пересекают форматирование, но не соседние абзацы", () => {
  const html = "<p>{{<strong>task</strong>}} {{name}} {{a</p><p>b}}</p>";
  expect(findVariables(html)).toEqual(["task", "name"]);
  const substituted = substituteVariables(html, { task: "List<T>", name: "Q" });
  expect(
    new DOMParser().parseFromString(substituted, "text/html").body.textContent,
  ).toBe("List<T> Q {{ab}}");
});
it("кэш не принимает запоздалый результат из предыдущей папки", async () => {
  const path = "test.ts";
  resetTreeTokenCache();
  let release!: (f: File) => void;
  const wait = new Promise<File>((resolve) => {
    release = resolve;
  });
  const pending = loadTreeFileTokens({
    name: path,
    path,
    type: "file",
    children: [],
    fileRef: { getFile: () => wait } as FileSystemFileHandle,
  });
  resetTreeTokenCache();
  await loadTreeFileTokens({
    name: path,
    path,
    type: "file",
    children: [],
    fileRef: new File(["B"], path),
  });
  release(new File(["A".repeat(800)], path));
  await pending;
  expect(getCachedTreeTokens(path)).toBe(1);
});
it("не выдаёт частичное дерево за полное", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ truncated: true, tree: [] }),
    }),
  );
  try {
    await expect(
      fetchGithubTree({ owner: "a", repo: "b", branch: "main" }),
    ).rejects.toThrow(/GitHub/);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("вставка списка учитывает смешанные уровни, не захватывает обычные абзацы", () => {
  const lists = parseList("5) five\n6) six\n  • nested\n- plain");
  expect(lists?.[0].attrs?.start).toBe(5);
  expect(lists?.[0].content?.[1].content?.[1].type).toBe("bulletList");
  expect(lists?.[1].type).toBe("bulletList");
  expect(parseList("intro\n- item")).toBeNull();
});
it("простая таблица в Markdown экранирует разделитель", () => {
  const result = htmlToMarkdown(
    "<table><tbody><tr><th><p>keyID</p></th></tr><tr><td><p>a|b</p></td></tr></tbody></table>",
  );
  expect(result).not.toContain("<table");
  expect(result).toContain("a\\|b");
});
it("лимит включает содержимое промпта", () => {
  expect(() => validateExportLimits("png", [], "x".repeat(150001))).toThrow();
});
