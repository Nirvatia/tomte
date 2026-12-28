import { test, expect, type Page } from "./test";
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
});
async function split(page: Page) {
  await page.getByTitle("Документ и режимы").click();
  await page.getByText("Рядом", { exact: true }).click();
  const area = page.locator(".md-edit");
  await expect(area).toBeEditable();
  return area;
}
async function persisted(page: Page) {
  return page.evaluate(async () => {
    const dbPath = "/src/utils/projectDb.ts",
      stores = "/src/stores/index.ts",
      zip = "/src/utils/backup.ts",
      actions = "/src/utils/projectActions.ts";
    const { activeProject } = await import(/* @vite-ignore */ stores);
    const { loadProject } = await import(/* @vite-ignore */ dbPath);
    const { buildBackup, parseBackup } = await import(/* @vite-ignore */ zip);
    const { flushPendingEditorSave } = await import(/* @vite-ignore */ actions);
    await flushPendingEditorSave();
    let id = "";
    activeProject.subscribe((p: { id: string }) => (id = p.id))();
    const project = await loadProject(id);
    const summary = (p: typeof project) => ({
      id: p.id,
      files: p.files.map((f: { content: string }) => f.content),
      versions: Object.values(p.fileVersions ?? {})
        .flat()
        .map((v) => (v as { content: string }).content),
      refs: p.attachments.map((a: { name: string; refNumber: number }) => [
        a.name,
        a.refNumber,
      ]),
    });
    return [summary(project), summary(parseBackup(buildBackup(project)))];
  });
}
test("literal tags, XML instructions, entities and generics survive split mode", async ({
  page,
}) => {
  const text =
    "API <Widget> <strong>alpha</strong> &copy; x < 42 <instructions><files>abc</files></instructions> Map<K, V>";
  const editor = page.locator(".tiptap-prose");
  await editor.click();
  await page.keyboard.insertText(text);
  const area = await split(page);
  await area.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("!");
  await expect(editor).toHaveText(text + "!");
  await expect(editor.locator("strong")).toHaveCount(0);
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  await expect(page.locator(".preview-content")).toContainText(text + "!");
  await page.keyboard.press("Escape");
  await persisted(page);
  await page.reload();
  await expect(editor).toHaveText(text + "!");
});
test("fast initial typing and paste survive delayed IndexedDB and a tab switch", async ({
  page,
}) => {
  const editor = page.locator(".tiptap-prose");
  await editor.click();
  await page.keyboard.insertText("Before");
  const area = await split(page);
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (
      ...args: Parameters<typeof original>
    ) {
      const tx = original.apply(this, args);
      if (args[1] === "readwrite") {
        const store = tx.objectStore("projects"),
          until = performance.now() + 240;
        function hold() {
          if (performance.now() < until) store.get("delay").onsuccess = hold;
        }
        hold();
      }
      return tx;
    };
  });
  await area.focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("abcdef");
  await page.keyboard.insertText(" + paste");
  await expect(area).toHaveValue("abcdef + paste");
  await page.keyboard.press("Control+Alt+n");
  await expect(page.getByRole("tab")).toHaveCount(2);
  const [saved] = await persisted(page);
  expect(saved.files[0]).toContain("abcdef + paste");
  expect(saved.versions).toEqual(["<p>Before</p>"]);
});
test("opening and closing focused editor tabs has no unhandled errors", async ({
  page,
}) => {
  const editor = page.locator(".tiptap-prose");
  await editor.click();
  await page.keyboard.insertText("original");
  await page.keyboard.press("Control+Alt+n");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(editor).toHaveText("");
  await editor.click();
  await page.keyboard.insertText("second");
  await page.keyboard.press("Control+Alt+w");
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(editor).toHaveText("original");
  expect((await persisted(page))[0].files).toEqual([
    "<p>original</p>",
    "<p>second</p>",
  ]);
});
test("two tabs keep both manual versions and permanent attachment labels through ZIP", async ({
  page,
  context,
}) => {
  const peer = await context.newPage();
  await peer.goto("/");
  await expect(peer.locator(".tiptap-prose")).toBeEditable();
  expect((await persisted(peer))[0].id).toBe((await persisted(page))[0].id);
  for (const [tab, text] of [
    [page, "alpha"],
    [peer, "beta"],
  ] as const) {
    await tab.locator(".tiptap-prose").click();
    await tab.keyboard.insertText(text);
    await tab
      .getByRole("tab", { name: "Вкладка main" })
      .click({ button: "right" });
    await tab.getByRole("menuitem", { name: "История версий" }).click();
    const history = tab.getByRole("dialog", { name: "История: main" });
    await history.getByRole("button", { name: "Сохранить версию" }).click();
    await expect(history.getByText("Версия 1")).toBeVisible();
    await tab.keyboard.press("Escape");
    const editor = tab.locator(".tiptap-prose");
    await editor.focus();
    await tab.keyboard.press("Control+End");
    await tab.keyboard.insertText(" ");
    await tab
      .locator('[data-tour="attachments"] input[type="file"]')
      .setInputFiles({
        name: text + ".txt",
        mimeType: "text/plain",
        buffer: Buffer.from(text),
      });
    await tab.getByRole("button", { name: text + ".txt", exact: true }).click();
    await expect(editor).toContainText(text + ".txt]");
    await persisted(tab);
  }
  for (const saved of await persisted(peer)) {
    expect.soft(saved.versions.sort()).toEqual(["<p>alpha</p>", "<p>beta</p>"]);
    expect.soft(saved.refs).toEqual([
      ["alpha.txt", 1],
      ["beta.txt", 2],
    ]);
    expect
      .soft(saved.files.sort())
      .toEqual([
        "<p>alpha [FILE_1: alpha.txt] </p>",
        "<p>beta [FILE_2: beta.txt] </p>",
      ]);
  }
});

test("canceling a lossy Markdown conversion leaves the rich text unchanged", async ({
  page,
}) => {
  const editor = page.locator(".tiptap-prose");
  await editor.click();
  await page.keyboard.press("Control+u");
  await page.keyboard.insertText("underlined");
  await expect(editor.locator("u")).toHaveText("underlined");
  const area = await split(page);
  await area.fill("replaced");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Markdown");
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await expect(editor.locator("u")).toHaveText("underlined");
  await expect(area).toHaveCount(0);
  const [saved] = await persisted(page);
  expect(saved.versions).toHaveLength(0);
  expect(saved.files[0]).toContain("underlined");
});
test("raw prompt tags stay literal alongside actual Markdown styles and code", async ({
  page,
}) => {
  const area = await split(page);
  await area.fill(
    "**Task** <instructions>hello</instructions> and List<T> with " +
      String.fromCharCode(96) +
      "<Widget> &copy;" +
      String.fromCharCode(96),
  );
  const editor = page.locator(".tiptap-prose");
  await expect(editor.locator("strong")).toHaveText("Task");
  await expect(editor).toContainText(
    "<instructions>hello</instructions> and List<T>",
  );
  await expect(editor.locator("code")).toHaveText("<Widget> &copy;");
});
