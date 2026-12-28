import { test, expect, type Page } from "./test";

/**
 * Этап 10.5. Экстрактор с записью на диск: извлечённые файлы уходят
 * в выбранную папку через File System Access API. Папка в тесте —
 * in-memory заглушка showDirectoryPicker.
 */

const MARKDOWN = `Результат агента:

**src/a.ts**
\`\`\`ts
export const a = 1;
\`\`\`

**src/b.ts**
\`\`\`ts
export const b = 2;
\`\`\`
`;

test("экстрактор: запись файлов в папку с планом изменений", async ({
  page,
}) => {
  // In-memory папка: b.ts уже существует с другим содержимым.
  await page.addInitScript(() => {
    class StubFile {
      content: string;
      constructor(content = "") {
        this.content = content;
      }
      async getFile() {
        return new File([this.content], "stub");
      }
      createWritable = async () => ({
        write: async (data: string) => {
          this.content = String(data);
        },
        close: async () => {},
        abort: async () => {},
      });
    }
    class StubDir {
      name: string;
      dirs: Record<string, StubDir> = {};
      files: Record<string, StubFile> = {};
      constructor(name = "demo") {
        this.name = name;
      }
      async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
        if (!this.dirs[name]) {
          if (!opts?.create) throw new DOMException("nf", "NotFoundError");
          this.dirs[name] = new StubDir(name);
        }
        return this.dirs[name];
      }
      async getFileHandle(name: string, opts?: { create?: boolean }) {
        if (!this.files[name]) {
          if (!opts?.create) throw new DOMException("nf", "NotFoundError");
          this.files[name] = new StubFile();
        }
        return this.files[name];
      }
    }
    const root = new StubDir("demo");
    const src = new StubDir("src");
    src.files["b.ts"] = new StubFile("export const b = 1;");
    root.dirs["src"] = src;
    (window as unknown as { __stubRoot: StubDir }).__stubRoot = root;
    window.showDirectoryPicker = async () =>
      root as unknown as FileSystemDirectoryHandle;
  });

  await page.goto("/");
  const editor = page
    .locator(".tiptap-wrapper [contenteditable='true']")
    .first();
  await expect(editor).toBeEditable({ timeout: 15_000 });

  await page.getByRole("button", { name: "Открыть экстрактор кода" }).click();

  const dialog = page.getByRole("dialog", { name: "Экстрактор кода" });
  await expect(dialog).toBeVisible();
  await dialog.locator("textarea").first().fill(MARKDOWN);
  await dialog.getByRole("button", { name: "Распознать файлы" }).click();

  // Запись в папку: план — a.ts новый, b.ts изменённый.
  await dialog.getByRole("button", { name: "Записать в папку…" }).click();
  const plan = page.getByRole("dialog", {
    name: "Запись извлечённых файлов в папку",
  });
  await expect(plan).toBeVisible();
  await expect(plan.getByText("src/a.ts").first()).toBeVisible();
  await expect(plan.getByText("src/b.ts").first()).toBeVisible();
  await expect(plan.getByText("новый").first()).toBeVisible();
  await expect(plan.getByText(/\+\d+ \/ −\d+/)).toBeVisible();

  await plan.getByRole("button", { name: /Записать \d+/ }).click();
  await expect(page.getByText(/Записано файлов: \d+/)).toBeVisible();

  // Папка-заглушка получила оба файла с новым содержимым.
  const written = await page.evaluate(async () => {
    const root = (window as unknown as { __stubRoot: any }).__stubRoot;
    const src = await root.getDirectoryHandle("src");
    const a = await (await src.getFileHandle("a.ts")).getFile();
    const b = await (await src.getFileHandle("b.ts")).getFile();
    return { a: await a.text(), b: await b.text() };
  });
  expect(written.a).toBe("export const a = 1;");
  expect(written.b).toBe("export const b = 2;");
});

// Реальные операции чтения, записи и удаления в OPFS отдельного контекста.
// Изолируем системный диалог, чтобы тест не мог выбрать пользовательскую папку.
async function openExtractor(page: Page, markdown = MARKDOWN) {
  await page.addInitScript(() => {
    window.showDirectoryPicker = () => navigator.storage.getDirectory();
  });
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  await page.getByRole("button", { name: "Открыть экстрактор кода" }).click();
  const extractor = page.getByRole("dialog", { name: "Экстрактор кода" });
  await extractor.locator("textarea").first().fill(markdown);
  await extractor.getByRole("button", { name: "Распознать файлы" }).click();
  return {
    pick: extractor.getByRole("button", { name: "Записать в папку…" }),
    plan: page.getByRole("dialog", {
      name: "Запись извлечённых файлов в папку",
    }),
  };
}

async function disk(page: Page, name: string, value?: string) {
  return page.evaluate(
    async ({ name, value }) => {
      const root = await navigator.storage.getDirectory();
      const create = value !== undefined;
      try {
        const dir = await root.getDirectoryHandle("src", { create });
        const file = await dir.getFileHandle(name, { create });
        if (create) {
          const stream = await file.createWritable();
          await stream.write(value);
          await stream.close();
        }
        return (await file.getFile()).text();
      } catch (error) {
        if (
          !create &&
          error instanceof DOMException &&
          error.name === "NotFoundError"
        )
          return null;
        throw error;
      }
    },
    { name, value },
  );
}

test("отклонённые блоки не создают файл и не удаляют исходную строку", async ({
  page,
}) => {
  const { plan, pick } = await openExtractor(page);
  await disk(page, "b.ts", "original");
  await pick.click();
  const write = plan.getByRole("button", { name: /Записать \d+/ });
  await plan.getByText("Diff · src/a.ts").click();
  await plan.locator("details input").first().uncheck();
  await expect(write).toHaveText("Записать 1");
  await plan.getByText("Diff · src/b.ts").click();
  const replacement = plan.locator("details").last().locator("input");
  await expect(replacement).toHaveCount(1);
  await replacement.uncheck();
  await expect(write).toBeDisabled();
  await expect(write).toHaveText("Записать 0");
  await plan.locator("details input").first().check();
  await write.click();
  await expect(plan.getByText("Отменить", { exact: true })).toBeEnabled();
  expect(await disk(page, "b.ts")).toBe("original");
  expect(await disk(page, "a.ts")).toBe("export const a = 1;");
  await plan.getByText("Отменить", { exact: true }).click();
  await expect.poll(() => disk(page, "a.ts")).toBeNull();
});

test("обнуление требует подтверждения до любой записи и откатывается", async ({
  page,
}) => {
  const { plan, pick } = await openExtractor(
    page,
    MARKDOWN.replace("export const b = 2;", ""),
  );
  await disk(page, "b.ts", "original");
  await pick.click();
  const write = plan.getByRole("button", { name: "Записать 2" });
  await write.click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("src/b.ts");
  await confirm.getByRole("button", { name: "Отмена" }).click();
  expect(await disk(page, "a.ts")).toBeNull();
  expect(await disk(page, "b.ts")).toBe("original");
  await write.click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Очистить и записать" })
    .click();
  const undo = plan.getByText("Отменить", { exact: true });
  await expect(undo).toBeEnabled();
  expect(await disk(page, "b.ts")).toBe("");
  await undo.click();
  await expect(undo).toBeHidden();
  expect(await disk(page, "b.ts")).toBe("original");
  expect(await disk(page, "a.ts")).toBeNull();
});

test("обновление сравнения после внешней правки и безопасный частичный откат", async ({
  page,
}) => {
  const { plan, pick } = await openExtractor(
    page,
    MARKDOWN.replace("export const b = 2;", "first\nfixed\nlast"),
  );
  await disk(page, "b.ts", "old\nfixed\nend");
  await pick.click();
  await expect(plan.getByText("Diff · src/b.ts")).toBeVisible();
  await disk(page, "b.ts", "external\nfixed\nend");
  await plan.getByRole("button", { name: "Записать 2" }).click();
  await plan.getByText(/Обновить сравнение/).click();
  await expect(plan.getByRole("button", { name: "Записать 0" })).toBeDisabled();
  await plan.getByText("Diff · src/b.ts").click();
  await expect(plan.locator("details")).toContainText("external");
  await plan.locator("details input").first().check();
  await plan.getByRole("button", { name: "Записать 1" }).click();
  const undo = plan.getByText("Отменить", { exact: true });
  await expect(undo).toBeEnabled();
  expect(await disk(page, "b.ts")).toBe("first\nfixed\nend");
  await disk(page, "a.ts", "manual");
  await undo.click();
  await expect(plan.getByRole("alert")).toContainText("src/a.ts");
  expect(await disk(page, "a.ts")).toBe("manual");
  expect(await disk(page, "b.ts")).toBe("external\nfixed\nend");
});

test("отмена выбора папки и отказ в доступе оставляют исходный ответ доступным", async ({
  page,
}) => {
  const { plan, pick } = await openExtractor(page);
  for (const name of ["AbortError", "NotAllowedError"]) {
    await page.evaluate((name) => {
      window.showDirectoryPicker = async () => {
        throw new DOMException("picker refused", name);
      };
    }, name);
    await pick.click();
    await expect(plan).toBeHidden();
    await expect(pick).toBeEnabled();
    if (name === "NotAllowedError")
      await expect(
        page.getByText(/доступ|picker refused/i).first(),
      ).toBeVisible();
  }
  await page.evaluate(() => {
    window.showDirectoryPicker = () => navigator.storage.getDirectory();
  });
  await pick.click();
  await plan.getByRole("button", { name: "Отмена" }).click();
  await expect(plan).toBeHidden();
  expect(await disk(page, "a.ts")).toBeNull();
});

test("сбой открытия потока не оставляет пустой файл, отказ отката не теряет журнал", async ({
  page,
}) => {
  const { plan, pick } = await openExtractor(page);
  await disk(page, "b.ts", "old");
  await pick.click();
  await page.evaluate(() => {
    const open = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      if (
        this.name === "a.ts" ||
        (await (await this.getFile()).text()) === "export const b = 2;"
      )
        throw new DOMException("denied", "NotAllowedError");
      return open.call(this, options);
    };
  });
  await plan.getByRole("button", { name: "Записать 2" }).click();
  const alert = plan.getByRole("alert");
  await expect(alert).toContainText("src/a.ts");
  expect(await disk(page, "a.ts")).toBeNull();
  expect(await disk(page, "b.ts")).toBe("export const b = 2;");
  await plan.getByText("Отменить", { exact: true }).click();
  await expect(alert).toContainText("src/b.ts");
  await expect(alert).toContainText("src/a.ts");
  await expect(plan.getByText("Скачать резервную копию")).toBeEnabled();
  await plan.getByText(/Обновить сравнение/).click();
  await expect(plan.getByRole("button", { name: "Записать 0" })).toBeDisabled();
  await expect(alert).toContainText("src/b.ts");
  expect(await disk(page, "b.ts")).toBe("export const b = 2;");
});
