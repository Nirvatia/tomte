import { unzipSync, strFromU8 } from "fflate";
import { test, expect, type Page } from "./test";
import { readFileSync } from "node:fs";

async function open(page: Page, content: string) {
  await page.addInitScript(() => {
    let text = "unchanged";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (s: string) => {
          text = s;
        },
        readText: async () => text,
      },
    });
  });
  await page.goto("/");
  const ed = page.locator(".tiptap-prose");
  await ed.click();
  await page.keyboard.insertText(content);
  return ed;
}
async function required(page: Page) {
  await open(page, "Hello {{task}}");
  await page.evaluate(async () => {
    const path = "/src/stores/index.ts";
    const { patchContext } = await import(/* @vite-ignore */ path);
    patchContext({
      variables: { task: { required: true, label: "Task", value: "   " } },
    });
  });
}
const copied = (page: Page) =>
  page.evaluate(() => navigator.clipboard.readText());
test("required fields cannot be overridden in preview and can be fixed there", async ({
  page,
}) => {
  await required(page);
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  const d = page.getByRole("dialog").first();
  await d.getByText("Markdown", { exact: true }).click();
  await expect(d.getByRole("checkbox")).toHaveCount(0);
  await expect(
    d.getByRole("button", { name: "Копировать", exact: true }),
  ).toBeDisabled();
  await d.getByText("Переменные шаблона", { exact: true }).click();
  const vars = page.getByRole("dialog", { name: "Переменные шаблона" });
  await vars.locator("input").fill("ready");
  await vars.getByRole("button", { name: "Экспортировать" }).click();
  await d.getByText("Markdown", { exact: true }).click();
  await d.getByRole("button", { name: "Копировать", exact: true }).click();
  await expect.poll(() => copied(page)).toBe("Hello ready");
});
test("whitespace stays in the form for correction and never reaches the clipboard", async ({
  page,
}) => {
  await required(page);
  await page.getByTitle("Копировать промпт").click();
  const vars = page.getByRole("dialog", { name: "Переменные шаблона" });
  await vars.locator("input").fill(" \u00a0  ");
  await vars.getByRole("button", { name: "Экспортировать" }).click();
  await expect(vars.locator("input")).toHaveAttribute("aria-invalid", "true");
  await expect(vars.locator("input")).toBeFocused();
  expect(await copied(page)).toBe("unchanged");
  await vars.locator("input").fill("world");
  await vars.getByRole("button", { name: "Экспортировать" }).click();
  await expect.poll(() => copied(page)).toBe("Hello world");
});
test("plain text copy blocks required placeholders", async ({ page }) => {
  await required(page);
  await page
    .getByRole("button", { name: "Копировать текст", exact: true })
    .click();
  await expect(
    page.getByText(/Заполните обязательное поле/).first(),
  ).toBeVisible();
  expect(await copied(page)).toBe("unchanged");
});
test("raw editor and code block copy review the exact masked text", async ({
  page,
}) => {
  const ed = await open(
    page,
    'Example password="correct horse battery staple" end',
  );
  await page
    .getByRole("button", { name: "Копировать текст", exact: true })
    .click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Example");
  await expect(confirm).not.toContainText("horse");
  expect(await copied(page)).toBe("unchanged");
  await confirm.getByRole("button", { name: "Подтвердить" }).click();
  await expect.poll(() => copied(page)).toContain("••••");
  expect(await copied(page)).not.toContain("horse");
  await ed.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("/код");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText('token="first second third"');
  await ed.getByRole("button", { name: "Копировать", exact: true }).click();
  await expect(confirm).toContainText("••••");
  await confirm.getByRole("button", { name: "Подтвердить" }).click();
  await expect.poll(() => copied(page)).not.toContain("Example");
  expect(await copied(page)).not.toMatch(/first|second|third/);
});
test("masked prompt, preview, Markdown download and saved template agree", async ({
  page,
}) => {
  const ed = await open(
    page,
    'Example password="correct horse battery staple"',
  );
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("Another paragraph");
  await page.getByTitle("Копировать промпт").click();
  const review = page.getByRole("dialog", { name: "Проверка промпта" });
  await expect(review).toContainText("Example");
  await expect(review).not.toContainText("horse");
  await review.getByText("Скрыть в результате").click();
  await expect.poll(() => copied(page)).toContain("••••");
  const md = await copied(page);
  expect(md).not.toMatch(/horse|battery|staple/);
  expect(md).toContain("Another paragraph");
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Скрыть в результате").click();
  await dialog.getByText("Markdown", { exact: true }).click();
  await expect(dialog.locator("pre")).toHaveText(md);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Экспорт", exact: true }).click();
  await page.getByRole("menuitem", { name: "Markdown" }).click();
  const download = page.waitForEvent("download");
  await review.getByText("Скрыть в результате").click();
  expect(readFileSync(await (await download).path(), "utf8")).toEqual(md);
  await page.locator("button.icon-btn[aria-label='Контекст']").click();
  await page.getByText(/Библиотека шаблонов/).click();
  await page.getByText("Сохранить шаблон").click();
  const library = await page.evaluate(() =>
    localStorage.getItem("tomte:library"),
  );
  expect(library).not.toMatch(/horse|battery|staple/);
  expect(library).toContain("Another paragraph");
  await expect(ed).toContainText("correct horse battery staple");
});

test("ZIP of prompts waits for consent and contains only the masked copy", async ({
  page,
}) => {
  const ed = await open(page, 'Example password="zip secret phrase"');
  await page
    .getByRole("button", { name: "Выбрать файлы", exact: true })
    .click();
  await page
    .getByRole("toolbar", { name: "Действия с выбранными файлами" })
    .locator(".checkbox-wrapper")
    .click();
  const zip = page.getByRole("button", {
    name: "Скачать выбранные файлы как ZIP",
  });
  await zip.click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("••••");
  await expect(confirm).not.toContainText("secret phrase");
  await confirm.getByRole("button", { name: "Отмена" }).click();
  await zip.click();
  const download = page.waitForEvent("download");
  await confirm.getByRole("button", { name: "Подтвердить" }).click();
  const files = unzipSync(readFileSync(await (await download).path()));
  const md = strFromU8(Object.values(files)[0]);
  expect(md).not.toMatch(/zip secret|phrase/);
  expect(md).toContain("••••");
  await expect(ed).toContainText("zip secret phrase");
});
test("missing required input blocks file export until it has a value", async ({
  page,
}) => {
  await required(page);
  await page.getByRole("button", { name: "Экспорт", exact: true }).click();
  await page.getByRole("menuitem", { name: "Markdown" }).click();
  const form = page.getByRole("dialog", { name: "Переменные шаблона" });
  const submit = form.getByRole("button", { name: "Экспортировать" });
  await submit.click();
  await expect(form.getByRole("alert")).toContainText("{{task}}");
  await form.locator("input").fill("download");
  const downloading = page.waitForEvent("download");
  await submit.click();
  expect(readFileSync(await (await downloading).path(), "utf8")).toBe(
    "Hello download",
  );
});
