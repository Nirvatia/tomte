import { test, expect, type Page } from "@playwright/test";

const editor = (page: Page) => page.locator(".tiptap-prose");
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function paste(page: Page, text: string) {
  await editor(page).evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
}
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(editor(page)).toBeEditable({ timeout: 15000 });
  await editor(page).click();
});
test("быстрая отмена не возвращает промежуточную версию", async ({ page }) => {
  const k = page.keyboard;
  await k.type("plan");
  const saved = page.getByText("Сохранено", { exact: true });
  await expect(saved).toBeVisible();
  await k.type("X");
  await k.press("Backspace");
  await expect(saved).toBeVisible();
  // Wait beyond the autosave delay to detect a stale queued transaction.
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(editor(page)).toHaveText("plan");
});
test("история отмены изолирована между промптами", async ({ page }) => {
  await page.keyboard.type("private");
  await page
    .getByRole("tablist")
    .getByRole("button", { name: "Создать новый файл промпта" })
    .click();
  const input = page.locator('input[placeholder="Имя файла..."]');
  await input.fill("B");
  await input.press("Enter");
  await expect(editor(page)).toHaveText("");
  await editor(page).click();
  await page.keyboard.press("Control+z");
  await expect(editor(page)).toHaveText("");
});
test("список из буфера можно продолжить и начать заново", async ({ page }) => {
  const root = editor(page);
  await paste(page, "- one\n  - child\n1. A\n2. B");
  await expect(root.locator("ul ul li")).toHaveText("child");
  await root.locator("ol li p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await button(page, "Продолжить с 3").click();
  await page.keyboard.type("C");
  await expect(root.locator("ol li")).toHaveText(["A", "B", "C"]);
  await button(page, "Начать с 1").click();
  await expect(root.locator("ol")).toHaveCount(2);
  await expect(root.locator("ol").last()).toHaveText("C");
  await page.keyboard.press("Control+z");
  await expect(root.locator("ol")).toHaveCount(1);
  await expect(root.locator("ol li")).toHaveText(["A", "B", "C"]);
});
test("вставка TSV расширяет таблицу, новая строка получает фокус", async ({
  page,
}) => {
  const root = editor(page);
  await button(page, "Вставить таблицу").click();
  await button(page, "Таблица 2×2").click();
  await root.locator("td").first().click();
  await expect(root.locator("td").first()).toHaveClass(/active-cell/);
  await paste(page, "A\tB\nC\tD");
  await expect(root.locator("td")).toHaveText(["A", "B", "C", "D"]);
  await root.locator("td").last().click();
  await button(page, "Добавить строку ниже").click();
  await page.keyboard.type("E");
  await expect(root.locator("td")).toHaveText(["A", "B", "C", "D", "", "E"]);
  await root.locator("td").first().click();
  await expect(root.locator("td").first()).toHaveClass(/active-cell/);
  await paste(page, "Z\tY");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Отмена" })
    .click();
  await expect(root.locator("td").first()).toHaveText("A");
  const box = (await root.locator("th").first().boundingBox())!;
  await page.mouse.move(box.x + box.width - 2, box.y + 10);
  const grip = root.locator(".column-resize-handle").first();
  await expect(grip).toBeVisible();
  expect(
    Math.abs((await grip.boundingBox())!.x - box.x - box.width),
  ).toBeLessThan(6);
});
test("на узкой панели можно создать таблицу и открыть её меню", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await button(page, "Форматирование").click();
  await page.getByRole("menuitem", { name: "Вставить таблицу" }).click();
  await button(page, "Таблица 2×2").click();
  await button(page, "Действия с таблицей").click();
  const menu = page.getByRole("menu", { name: "Действия с таблицей" });
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
});
test("ссылка с именем не перенаправляется после удаления предыдущего вложения", async ({
  page,
}) => {
  const section = page.locator('[data-tour="attachments"]');
  await section.locator('input[type="file"]').setInputFiles(
    ["alpha", "beta", "gamma"].map((name) => ({
      name: name + ".txt",
      mimeType: "text/plain",
      buffer: Buffer.from(name),
    })),
  );
  await button(page, "Вставить ссылку на файл beta.txt").click();
  await button(page, "Удалить файл alpha.txt").click();
  const link = editor(page).locator(".attachment-ref");
  await expect(link).toHaveText("[FILE_2: beta.txt]");
  await link.click();
  await expect(page.getByRole("dialog", { name: /beta\.txt/ })).toBeVisible();
});

test("смена типа списка затрагивает только выделенные пункты", async ({
  page,
}) => {
  const k = page.keyboard;
  await k.type("1) one");
  await k.press("Tab");
  await expect(editor(page)).toBeFocused();
  await k.press("Enter");
  await k.type("two");
  await k.press("Home");
  await k.press("Shift+End");
  await k.press("Control+Shift+8");
  await expect(editor(page).locator("ol li")).toHaveText("one");
  await expect(editor(page).locator("ul li")).toHaveText("two");
});

test("быстрый Enter после перехода в конец сохраняет предыдущий абзац", async ({
  page,
}) => {
  const k = page.keyboard;
  await k.type("Previous");
  await expect(page.getByText("Сохранено", { exact: true })).toBeVisible();
  await page.reload();
  await editor(page).click();
  await k.press("End");
  await k.press("Enter");
  await k.type("5. next");
  await expect(editor(page).locator(":scope > p").first()).toHaveText(
    "Previous",
  );
  await expect(editor(page).locator("ol li")).toHaveText("next");
});
