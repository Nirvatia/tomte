import { test, expect } from "./test";

test.describe("Предпросмотр", () => {
  test("открывается кнопкой в шапке", async ({ page }) => {
    await page.goto("/");

    // Ждём инициализацию
    await expect(
      page.getByRole("region", { name: "Область редактора" }),
    ).toBeVisible({ timeout: 15_000 });

    // Вводим текст в редактор
    const editor = page.locator(".tiptap-prose");
    await editor.click();
    await page.keyboard.type("Тестовый контент для предпросмотра");

    // Кнопка «Предпросмотр» рядом с настройками и экспортом
    await page
      .getByRole("button", { name: "Предпросмотр", exact: true })
      .click();

    // Модалка предпросмотра открывается
    await expect(
      page.getByRole("dialog", { name: "Предпросмотр промпта" }),
    ).toBeVisible();

    // Контент отображается
    await expect(
      page.getByRole("dialog", { name: "Предпросмотр промпта" }),
    ).toContainText("Тестовый контент для предпросмотра");

    // Закрываем предпросмотр
    await page.getByRole("button", { name: "Закрыть предпросмотр" }).click();

    await expect(
      page.getByRole("dialog", { name: "Предпросмотр промпта" }),
    ).toBeHidden();
  });

  test("сохранение текста не закрывает Markdown в предпросмотре", async ({
    page,
  }) => {
    await page.goto("/");
    const editor = page.locator(".tiptap-prose");
    await editor.click();
    await page.keyboard.insertText("Проверка автосохранения");
    await page.getByTitle("Предпросмотр", { exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Предпросмотр промпта" });
    await dialog.getByRole("button", { name: "Markdown" }).click();

    await page.evaluate(async () => {
      const actions = "/src/utils/projectActions.ts";
      const { flushPendingEditorSave } = await import(
        /* @vite-ignore */ actions
      );
      await flushPendingEditorSave();
    });

    await expect(
      dialog.getByRole("button", { name: "Копировать", exact: true }),
    ).toBeEnabled();
    await expect(dialog.locator("pre")).toContainText(
      "Проверка автосохранения",
    );
  });

  test("пустой предпросмотр показывает заглушку", async ({ page }) => {
    await page.goto("/");

    await expect(
      page.getByRole("region", { name: "Область редактора" }),
    ).toBeVisible({ timeout: 15_000 });

    // Не вводим текст, сразу открываем предпросмотр
    await page
      .getByRole("button", { name: "Предпросмотр", exact: true })
      .click();

    // Видим заглушку "Нечего просматривать"
    await expect(page.getByText("Нечего просматривать")).toBeVisible();
  });
});

test("предпросмотр и Markdown учитывают выбор вложений и файлов дерева", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  await page.evaluate(async () => {
    const actions = "/src/utils/projectActions.ts";
    const stores = "/src/stores/index.ts";
    const { setProjectTreeSource } = await import(/* @vite-ignore */ actions);
    const { selectedProjectFiles } = await import(/* @vite-ignore */ stores);
    const names = ["first.ts", "second.ts"];
    await setProjectTreeSource({
      rootName: "demo",
      fileCount: 2,
      nodes: names.map((name) => ({
        name,
        path: name,
        type: "file",
        children: [],
        fileRef: new File(["content-" + name], name),
      })),
    });
    selectedProjectFiles.set(["second.ts"]);
  });
  await page
    .locator('[data-tour="attachments"] input[type="file"]')
    .setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("attachment-content"),
    });
  await expect(page.getByText("notes.txt", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Предпросмотр", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Предпросмотр промпта" });
  await expect(dialog).toContainText("content-second.ts");
  await expect(dialog).not.toContainText("content-first.ts");
  await expect(dialog).not.toContainText("attachment-content");
  await dialog.getByRole("button", { name: "Markdown" }).click();
  await expect(
    dialog.getByRole("button", { name: "Копировать", exact: true }),
  ).toBeVisible();
  const preview = await dialog.locator("pre").textContent();
  expect(preview).toContain("content-second.ts");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Экспорт", exact: true }).click();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Markdown" }).click();
  const stream = await (await downloaded).createReadStream();
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part);
  expect(Buffer.concat(parts).toString()).toBe(preview);
});
