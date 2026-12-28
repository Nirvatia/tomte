import { test, expect, type Page } from "./test";
async function open(page: Page, files: Record<string, string>) {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  await page.evaluate(async (files) => {
    const path = "/src/utils/projectActions.ts";
    const { setProjectTreeSource } = await import(/* @vite-ignore */ path);
    await setProjectTreeSource({
      rootName: "demo",
      fileCount: Object.keys(files).length,
      nodes: Object.entries(files).map(([name, value]) => ({
        name,
        path: name,
        type: "file",
        children: [],
        fileRef: new File([value], name),
      })),
    });
  }, files);
}
test("mobile reload applies .gitignore before any drawer opens", async ({
  page,
}) => {
  await open(page, {
    "private.txt": "LOCAL-ONLY",
    "ok.js": "allowed",
    ".gitignore": "private.txt\n",
  });
  await page.evaluate(async () => {
    const path = "/src/stores/index.ts";
    const { selectedProjectFiles } = await import(/* @vite-ignore */ path);
    selectedProjectFiles.set(["private.txt", "ok.js"]);
  });
  await expect(page.locator(".node-row input:checked")).toHaveCount(1);
  await expect(
    page.getByRole("status", { name: "Статус сохранения" }),
  ).toContainText("Сохранено");
  await page.setViewportSize({ width: 390, height: 770 });
  await page.reload();
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  const d = page.getByRole("dialog");
  await expect(d).toContainText("allowed");
  await expect(d).not.toContainText("LOCAL-ONLY");
  await expect(d).toContainText("Исключён фильтром");
});
test("shift selection and slash tree insertion honor the visible selection", async ({
  page,
}) => {
  await open(page, { "a.ts": "A", "b.txt": "HIDDEN", "c.ts": "C" });
  await page.getByPlaceholder("Найти в дереве…").fill(".ts");
  const boxes = page.locator(".node-row .checkbox-wrapper");
  await expect(boxes).toHaveCount(2);
  await boxes.first().click();
  await boxes.last().click({ modifiers: ["Shift"] });
  await page.getByPlaceholder("Найти в дереве…").fill("");
  await expect(page.locator(".node-row input:checked")).toHaveCount(2);
  await page
    .getByRole("combobox", { name: "Вставить дерево в редактор" })
    .selectOption("selected");
  const ed = page.locator(".tiptap-prose");
  await ed.click();
  await page.keyboard.type("/");
  await page
    .getByText("Вставить дерево в редактор", { exact: true })
    .last()
    .click();
  await expect(ed).toContainText("a.ts");
  await expect(ed).toContainText("c.ts");
  await expect(ed).not.toContainText("b.txt");
});
test("inline range survives templates and is shown as a range in the inspector", async ({
  page,
}) => {
  await open(page, { "one.txt": "one\ntwo\nthree\nfour" });
  const ed = page.locator(".tiptap-prose");
  await ed.click();
  await page.keyboard.type("@one");
  await page.keyboard.press("Enter");
  await ed.locator("[data-source]").click();
  await page.locator("#source-2").click();
  await page.getByText("Добавить в контекст", { exact: true }).click();
  await page.locator("button.icon-btn[aria-label='Контекст']").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("one.txt", { exact: true })).toHaveValue(
    "range",
  );
  await page.getByText(/Библиотека шаблонов/).click();
  await page.getByText("Сохранить шаблон").click();
  await page.locator("summary").filter({ hasText: "/ main" }).click();
  await page.getByText("Создать промпт", { exact: true }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  await expect(dialog).toContainText("L2–2");
  await expect(dialog).toContainText("two");
  await expect(dialog).not.toContainText("three");
});
test("full map skips .env, obeys omissions and does not append the same source twice", async ({
  page,
}) => {
  await open(page, {
    "main.ts":
      "export function alpha(){return 'KEEP'}\nexport function beta(){return 'OMIT'}",
    ".env": "DATABASE_URL=mock-db-url",
  });
  await page
    .locator(".node-row")
    .filter({ hasText: "main.ts" })
    .locator(".checkbox-wrapper")
    .click();
  await page
    .getByRole("button", { name: "Открыть генератор карты кода" })
    .click();
  const d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Сгенерировать" }).click();
  await d.getByText("Вставить или обновить").waitFor();
  await d
    .getByRole("combobox", { name: /Генератор карты кода/ })
    .selectOption("full");
  await d.locator("summary").filter({ hasText: "main.ts" }).click();
  await d.getByRole("checkbox", { name: /beta/ }).uncheck();
  await d.getByText("Вставить или обновить").click();
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  await d.getByText("Markdown", { exact: true }).click();
  const md = await d.locator("pre").first().textContent();
  expect(md?.match(/KEEP/g)).toHaveLength(1);
  expect(md).not.toMatch(/OMIT|mock-db-url/);
});

test("re-inserting an excluded @ asks before restoring the file", async ({
  page,
}) => {
  await open(page, { "one.txt": "RESTORED" });
  const ed = page.locator(".tiptap-prose");
  await ed.click();
  await page.keyboard.type("@one");
  await page.keyboard.press("Enter");
  await expect(ed.locator("[data-source]")).toHaveCount(1);
  await page.locator("button.icon-btn[aria-label='Контекст']").click();
  await page
    .getByRole("dialog")
    .locator(".row")
    .filter({ hasText: "one.txt" })
    .getByRole("button", { name: "Закрыть" })
    .click();
  await page.keyboard.press("Escape");
  await ed.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" @one");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Вернуть исключённый файл/)).toBeVisible();
  await page.getByRole("button", { name: "Подтвердить" }).click();
  await expect(ed.locator("[data-source]")).toHaveCount(2);
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("RESTORED");
});
test("a same-name replacement needs explicit review after reload", async ({
  page,
}) => {
  await open(page, { "main.js": "FIRST" });
  const box = page.locator(".node-row .checkbox-wrapper");
  await box.click();
  await page.evaluate(async () => {
    const path = "/src/utils/projectActions.ts";
    const { clearProjectTreeSource } = await import(/* @vite-ignore */ path);
    await clearProjectTreeSource();
  });
  await open(page, { "main.js": "SECOND" });
  await page.reload();
  await expect(page.locator(".node-row input")).not.toBeChecked();
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  const d = page.getByRole("dialog");
  await expect(d).toContainText("Источник отключён");
  await expect(d).not.toContainText("SECOND");
  await page.keyboard.press("Escape");
  await box.click();
  await expect(d).toContainText("SECOND");
  await d.getByText("Привязать этот файл").click();
  await expect(page.locator(".node-row input")).toBeChecked();
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  await expect(d).toContainText("SECOND");
});
test("direct map copy checks secrets before writing to the clipboard", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let text = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (s: string) => {
          text = s;
        },
        readText: async () => text,
      },
    });
  });
  await open(page, {
    "sample.txt": "token=mock-secret-1234",
    ".env.local": "SERVICE_VALUE=test-123",
  });
  await page
    .getByRole("button", { name: "Открыть генератор карты кода" })
    .click();
  const d = page.getByRole("dialog");
  await d
    .getByRole("combobox", { name: /Генератор карты кода/ })
    .selectOption("full");
  await d.getByRole("button", { name: "Сгенерировать" }).click();
  await expect(d).toContainText(".env.local");
  await d.getByRole("button", { name: "Копировать", exact: true }).click();
  await expect(page.getByText(/Скопировать с маскированием/)).toBeVisible();
  await page.getByRole("button", { name: "Подтвердить" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("[••••]");
  const content = await page.evaluate(() => navigator.clipboard.readText());
  expect(content).toContain("[••••]");
  expect(content).not.toMatch(/mock-secret-1234|test-123/);
});

test("templates with only inline references need confirmation on a different source", async ({
  page,
}) => {
  await open(page, { "one.txt": "FIRST" });
  const ed = page.locator(".tiptap-prose");
  await ed.click();
  await page.keyboard.type("@one");
  await page.keyboard.press("Enter");
  await expect(ed.locator("[data-source]")).toHaveCount(1);
  const context = page.locator("button.icon-btn[aria-label='Контекст']");
  await context.click();
  await page.getByText(/Библиотека шаблонов/).click();
  await page.getByText("Сохранить шаблон").click();
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const path = "/src/utils/projectActions.ts";
    const { clearProjectTreeSource } = await import(/* @vite-ignore */ path);
    await clearProjectTreeSource();
  });
  await open(page, { "one.txt": "SECOND" });
  await context.click();
  await page.getByText(/Библиотека шаблонов/).click();
  await page.locator("summary").filter({ hasText: "/ main" }).click();
  await page.getByText("Создать промпт", { exact: true }).click();
  await expect(page.getByText(/Сопоставить по пути/)).toContainText("one.txt");
  await page.getByRole("button", { name: "Подтвердить" }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("SECOND");
});
