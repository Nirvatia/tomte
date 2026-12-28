import { test, expect } from "./test";
test("выбор контекста живёт в промпте и сохраняется при перезагрузке", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  await page.evaluate(async () => {
    const path = "/src/utils/projectActions.ts";
    const { setProjectTreeSource } = await import(/* @vite-ignore */ path);
    const name = "main.ts";
    await setProjectTreeSource({
      rootName: "demo",
      fileCount: 1,
      nodes: [
        {
          name,
          path: name,
          type: "file",
          children: [],
          fileRef: new File(["ONE\nTWO\nTHREE"], name),
        },
      ],
    });
  });
  await page.locator(".node-row").getByTitle("Контекст").click();
  await page.locator("#source-2").click();
  await page.getByText("Добавить в контекст", { exact: true }).click();
  await expect(page.locator(".node-row input")).toBeChecked();
  await page.locator('[data-tour="new-prompt"]').click();
  await expect(page.locator(".node-row input")).not.toBeChecked();
  await page.reload();
  await expect(page.locator(".node-row input")).toBeChecked();
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  const preview = page.getByRole("dialog");
  await expect(preview).toContainText("TWO");
  await expect(preview).not.toContainText("THREE");
});
test("замена с отменой и синхронизация Markdown", async ({ page }) => {
  await page.goto("/");
  const editor = page.locator(".tiptap-prose");
  await editor.click();
  await page.keyboard.type("cat and cat");
  await page.keyboard.press("Control+h");
  await page.getByPlaceholder("Найти и заменить").fill("cat");
  await page.getByPlaceholder("Заменить на").fill("tea");
  await page.getByText("Все в документе").click();
  await expect(editor).toContainText("tea and tea");
  await page.keyboard.press("Escape");
  await editor.click();
  await page.keyboard.press("Control+z");
  await expect(editor).toContainText("cat and cat");
  await page.getByTitle("Документ и режимы").click();
  await page.getByText("Рядом", { exact: true }).click();
  await page.locator(".md-edit").fill("# Example\n\n1. one\n2. two");
  await expect(editor.locator("h1")).toHaveText("Example");
  await expect(editor.locator("li")).toHaveCount(2);
});
test("команда, счётчик o200k и маскирование результата", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const editor = page.locator(".tiptap-prose");
  await editor.click();
  await page.keyboard.type("/таб");
  await page.keyboard.press("Enter");
  await expect(editor.locator("table")).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/stores/index.ts";
    const { patchContext } = await import(/* @vite-ignore */ path);
    patchContext({ model: { modelId: "gpt-5", customTokens: 1000 } });
  });
  await expect(page.locator(".model-caption")).toContainText("o200k_base", {
    timeout: 12000,
  });
  await editor.click();
  await page.keyboard.insertText("sk-ABCDEFGHIJKLMN");
  await page.getByTitle("Копировать промпт").click();
  await page.getByText("Скрыть в результате").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("••••");
  await expect(editor).toContainText("sk-ABCDEFGHIJKLMN");
});

test("две папки с одинаковыми путями, индекс и зависимости", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  await page.evaluate(async () => {
    const path = "/src/utils/projectActions.ts";
    const { setProjectTreeSource } = await import(/* @vite-ignore */ path);
    function tree(rootName: string) {
      const files = [
        ["main.ts", 'import "./lib"\nexport function main(){ return 1 }'],
        ["lib.ts", "export function lib(){ return 42 }"],
      ];
      return {
        rootName,
        fileCount: 2,
        nodes: files.map(([name, body]) => ({
          name,
          path: name,
          type: "file",
          children: [],
          fileRef: new File([body], name),
        })),
      };
    }
    await setProjectTreeSource(tree("one"));
    void setProjectTreeSource(tree("two"), { interactive: true });
  });
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect(
    page.locator(".node-row").filter({ hasText: "main.ts" }),
  ).toHaveCount(2);
  await page
    .getByRole("button", { name: "Открыть генератор карты кода" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: /Генерировать|Сгенерировать|Построить/ })
    .click();
  await dialog.getByText(/Связи кода/).click();
  await dialog.getByRole("button", { name: "Граф", exact: true }).click();
  await expect(
    dialog.locator('svg path[stroke="var(--accent)"]').first(),
  ).toBeAttached();
  await dialog.getByText("Вставить или обновить").click();
  await expect(page.locator("pre[data-map]")).toContainText("function lib");
});
test("шаблон даёт независимую вкладку и сохраняет значения переменных", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator(".tiptap-prose").click();
  await page.keyboard.insertText("Hello {{name}}");
  await page.getByTitle("Контекст", { exact: true }).click();
  await page.getByText(/Библиотека шаблонов/).click();
  await page.getByPlaceholder("По умолчанию").fill("Tomte");
  await page.getByText("Сохранить шаблон").click();
  await page.locator("summary").filter({ hasText: "/ main" }).click();
  await page.getByText("Создать промпт", { exact: true }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await page.getByTitle("Предпросмотр", { exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Hello Tomte");
});

test("можно отказаться от части сокращений и отменить остальные", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  await page.evaluate(async () => {
    const sourcePath = "/src/utils/projectActions.ts";
    const { setProjectTreeSource } = await import(
      /* @vite-ignore */ sourcePath
    );
    const paths = ["a.txt", "b.txt", "keep.txt"];
    await setProjectTreeSource({
      rootName: "demo",
      fileCount: 3,
      nodes: paths.map((name) => ({
        name,
        path: name,
        type: "file",
        children: [],
        fileRef: new File([name.repeat(100)], name),
      })),
    });
    const storePath = "/src/stores/index.ts";
    const { patchContext } = await import(/* @vite-ignore */ storePath);
    patchContext({
      paths,
      rules: { "keep.txt": { mode: "full", pinned: true } },
    });
  });
  await page.locator("button.icon-btn[aria-label='Контекст']").first().click();
  const options = page
    .locator("details")
    .filter({ hasText: "Оптимизировать контекст" })
    .first();
  await options.locator("summary").first().click();
  await options.getByRole("spinbutton").fill("1");
  await options.getByText("Рассчитать").click();
  await options.getByRole("checkbox", { name: "a.txt" }).uncheck();
  await expect(options.getByRole("checkbox", { name: "keep.txt" })).toHaveCount(
    0,
  );
  await options.getByText("Применить").click();
  await expect(page.locator(".node-row input:checked")).toHaveCount(2);
  await options.getByText("Отменить").click();
  await expect(page.locator(".node-row input:checked")).toHaveCount(3);
});

test("поиск находит слово с разным оформлением, а перемещение сохраняет блок", async ({
  page,
}) => {
  await page.goto("/");
  const editor = page.locator(".tiptap-prose");
  await editor.click();
  await page.keyboard.type("first");
  await page.keyboard.press("Enter");
  await page.keyboard.type("se");
  await page.keyboard.press("Control+b");
  await page.keyboard.type("cond");
  await page.keyboard.press("Control+h");
  await page.getByPlaceholder("Найти и заменить").fill("second");
  await expect(page.getByRole("search")).toContainText("1/1");
  await page.keyboard.press("Escape");
  await page.getByTitle("Документ и режимы").click();
  await page.getByLabel("Все блоки").check();
  await page.getByRole("button", { name: "↑", exact: true }).last().click();
  await expect(editor.locator("p").first()).toHaveText("second");
  await expect(editor.locator("strong")).toHaveText("cond");
});

test("обновление папки сравнивает содержимое при совпадении размера и времени", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  await page.evaluate(async () => {
    const path = "/src/utils/projectActions.ts";
    const { setProjectTreeSource } = await import(/* @vite-ignore */ path);
    function tree(version: number) {
      return {
        rootName: "demo",
        fileCount: 3,
        nodes: [
          {
            name: "a.ts",
            fileRef: new File(["let a = " + version], "a.ts", {
              lastModified: 100,
            }),
          },
          {
            name: "same.ts",
            fileRef: new File(["ok"], "same.ts", { lastModified: version }),
          },
          { name: "unknown.ts" },
        ].map((node) => ({
          ...node,
          type: "file",
          path: node.name,
          children: [],
        })),
      };
    }
    await setProjectTreeSource(tree(1));
    void setProjectTreeSource(tree(2), { interactive: true });
  });
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("demo · 1");
  await expect(confirm).toContainText("~ a.ts");
  await expect(confirm).not.toContainText("same.ts");
  await expect(confirm).toContainText("? unknown.ts");
  await confirm.getByRole("button", { name: "Отмена" }).click();
  const saved = await page.evaluate(async () => {
    const path = "/src/stores/index.ts";
    const { activeProject } = await import(/* @vite-ignore */ path);
    let file: File;
    activeProject.subscribe(
      (project: { projectTreeSource: { nodes: { fileRef: File }[] } }) => {
        file = project.projectTreeSource.nodes[0].fileRef;
      },
    )();
    return file!.text();
  });
  expect(saved).toBe("let a = 1");
});
