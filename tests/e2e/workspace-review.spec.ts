import { test, expect, type Page } from "./test";

async function open(page: Page) {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable({ timeout: 15000 });
  await page.evaluate(async () => {
    const sourcePath = "/src/utils/projectActions.ts";
    const { setProjectTreeSource } = await import(
      /* @vite-ignore */ sourcePath
    );
    const files = [
      [
        "entry.ts",
        'import "./a"; import "./b"; // require("./fake")\nexport function app(){return 2}',
      ],
      ["a.ts", "export function a(){}"],
      ["b.ts", "export function b(){}"],
      ["repo.txt", "hit\n".repeat(205)],
    ];
    await setProjectTreeSource({
      rootName: "demo",
      fileCount: files.length,
      nodes: files.map(([name, body]) => ({
        name,
        path: name,
        type: "file",
        children: [],
        fileRef: new File([body], name),
      })),
    });
  });
}

test("при смене цели, параметров или исходников прежний план не применяется", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const path = "/src/stores/index.ts";
    const { patchContext } = await import(/* @vite-ignore */ path);
    patchContext({ paths: ["repo.txt"], reserve: [10, 20, 30] });
  });
  await page.locator("button.icon-btn[aria-label='Контекст']").first().click();
  const options = page
    .locator("details")
    .filter({ hasText: "Оптимизировать контекст" })
    .first();
  await options.locator("summary").first().click();
  const amount = options.getByRole("spinbutton");
  const calculate = options.getByText("Рассчитать");
  const apply = options.getByText("Применить");
  await amount.fill("1");
  await calculate.click();
  await expect(apply).toBeEnabled();
  await amount.fill("20000");
  await expect(apply).toHaveCount(0);
  await expect(options.locator("pre")).toHaveCount(0);
  await calculate.click();
  await expect(apply).toBeDisabled();
  await amount.fill("1");
  await calculate.click();
  await expect(apply).toBeEnabled();
  await options.getByRole("checkbox").first().uncheck();
  await expect(apply).toHaveCount(0);
  await calculate.click();
  await expect(apply).toBeEnabled();
  await page.evaluate(async () => {
    const path = "/src/utils/projectActions.ts";
    const { setProjectTreeSource } = await import(/* @vite-ignore */ path);
    await setProjectTreeSource({ rootName: "demo", fileCount: 0, nodes: [] });
  });
  await expect(apply).toHaveCount(0);
});

test("быстрый поиск ограничивает выдачу и применяет фильтры только к исходникам", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").selectOption("source");
  await dialog.getByPlaceholder(".ts").fill(".ts");
  const query = dialog.locator("input[aria-controls='quick-open-results']");
  await query.fill("repo");
  await expect(
    dialog.getByRole("option").filter({ hasText: "repo.txt" }),
  ).toHaveCount(0);
  await dialog.getByRole("combobox").selectOption("all");
  await expect(
    dialog.locator("li").filter({ hasText: "repo.txt" }),
  ).toHaveCount(1);
  await dialog.getByRole("combobox").selectOption("source");
  await dialog.getByPlaceholder(".ts").fill("");
  await query.fill("hit");
  await dialog
    .getByText(/Поиск по коду|Искать в коде/)
    .click({ timeout: 3000 });
  await expect(dialog.locator("li[role=option]")).toHaveCount(180);
  await expect(dialog.getByRole("status")).toContainText("180");
});

test("поиск, замена и возврат фокуса используют исходный Markdown", async ({
  page,
}) => {
  await open(page);
  await page.getByTitle("Документ и режимы").click();
  await page.getByText("Markdown", { exact: true }).first().click();
  const area = page.locator(".md-edit");
  await area.fill("**cat** and **cat**");
  await area.press("Control+f");
  const query = page.getByPlaceholder("Найти и заменить");
  await query.fill("**cat**");
  const selection = () =>
    area.evaluate((e: HTMLTextAreaElement) => [
      e.selectionStart,
      e.selectionEnd,
    ]);
  await expect.poll(selection).toEqual([0, 7]);
  await query.press("Enter");
  await expect.poll(selection).toEqual([12, 19]);
  await page.getByPlaceholder("Заменить на").fill("*tea*");
  await page.getByRole("button", { name: "Все в документе" }).click();
  await expect(area).toHaveValue("*tea* and *tea*");
  await page.keyboard.press("Escape");
  await expect(area).toBeFocused();
});

test("360 px: карта не обрезает действия, граф различает соседние импорты, редакторы расположены вертикально", async ({
  page,
}) => {
  await open(page);
  await page
    .getByRole("button", { name: "Открыть генератор карты кода" })
    .click();
  await page.setViewportSize({ width: 360, height: 720 });
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: /Генерировать|Сгенерировать|Построить/ })
    .click();
  await expect(dialog.getByPlaceholder("Файл, класс или метод")).toBeVisible();
  const copy = dialog.getByRole("button", { name: "Копировать", exact: true });
  await expect(copy).toBeInViewport({ ratio: 1 });
  await dialog.getByText(/Связи кода/).click();
  await dialog.getByRole("button", { name: "Граф", exact: true }).click();
  await expect(dialog.locator('svg path[stroke="var(--accent)"]')).toHaveCount(
    2,
  );
  await expect(dialog.locator("details.studio")).not.toContainText("fake");
  await page.keyboard.press("Escape");
  await page.getByTitle("Документ и режимы").click();
  await page.getByText("Рядом", { exact: true }).click();
  const md = await page.locator(".md-edit").boundingBox();
  const rich = await page.locator(".document-scroll").boundingBox();
  expect(md!.width).toBeGreaterThan(300);
  expect(rich!.width).toBeGreaterThan(300);
  expect(rich!.y).toBeGreaterThanOrEqual(md!.y + md!.height - 1);
});

test("бюджет отделяет резерв от Markdown и объясняет недоступность словаря", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "Worker", { value: undefined }),
  );
  await open(page);
  await page.evaluate(async () => {
    const path = "/src/stores/index.ts";
    const { patchContext } = await import(/* @vite-ignore */ path);
    patchContext({
      paths: ["repo.txt"],
      model: { modelId: "gpt-5", customTokens: 1000 },
      reserve: [100, 200, 150],
    });
  });
  await page.locator("button.icon-btn[aria-label='Контекст']").first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Резерв 450");
  await expect(dialog).toContainText("o200k_base недоступен");
  await expect(dialog).toContainText(/Оформление Markdown ≈ [1-9]/);
});

test("после перезагрузки снимок сохраняет байты, тип, имя и время", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  await page.evaluate(async () => {
    const sourcePath = "/src/utils/projectActions.ts";
    const { setProjectTreeSource } = await import(
      /* @vite-ignore */ sourcePath
    );
    await setProjectTreeSource({
      rootName: "demo",
      fileCount: 1,
      nodes: [
        {
          name: "data",
          path: "data",
          type: "file",
          children: [],
          fileRef: new File([new Uint8Array([0, 255, 42])], "data", {
            type: "application/octet-stream",
            lastModified: 12345,
          }),
        },
      ],
    });
  });
  await page.reload();
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  const snapshot = await page.evaluate(async () => {
    const path = "/src/stores/index.ts";
    const { projectTreeNodes } = await import(/* @vite-ignore */ path);
    let file: File;
    projectTreeNodes.subscribe((nodes: { fileRef: File }[]) => {
      file = nodes[0].fileRef;
    })();
    return [
      file!.name,
      file!.type,
      file!.lastModified,
      Array.from(new Uint8Array(await file!.arrayBuffer())),
    ];
  });
  expect(snapshot).toEqual([
    "data",
    "application/octet-stream",
    12345,
    [0, 255, 42],
  ]);
});
