import { checkBrowserErrors, test, expect } from "./test";

const themeOf = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.dataset.theme);

test("по умолчанию тема как в системе — и ставится до отрисовки", async ({
  browser,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ locale: "ru-RU", colorScheme });
    checkBrowserErrors(context);
    const page = await context.newPage();
    // Тему ставит скрипт в <head>: проверяем на DOMContentLoaded,
    // до того как запустилось приложение.
    await page.goto("/", { waitUntil: "domcontentloaded" });
    expect(await themeOf(page)).toBe(colorScheme);
    await context.close();
  }
});

test("переключатель меняет тему и запоминает выбор", async ({ browser }) => {
  const context = await browser.newContext({
    locale: "ru-RU",
    colorScheme: "dark",
  });
  checkBrowserErrors(context);
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable({
    timeout: 15_000,
  });

  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("menuitemradio", { name: "Светлая" }).click();
  expect(await themeOf(page)).toBe("light");
  // Переключатель темы оставляет меню открытым: эффект виден сразу.
  await expect(
    page.getByRole("menuitemradio", { name: "Светлая" }),
  ).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  // Проверяем итоговый цвет после плавной смены темы.
  await expect(page.locator(".app-root")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );

  await page.reload();
  expect(await themeOf(page)).toBe("light");

  await page.getByRole("button", { name: "Настройки" }).click();
  await page.getByRole("menuitemradio", { name: "Как в системе" }).click();
  expect(await themeOf(page)).toBe("dark");
  await context.close();
});

test("настройки: язык, обучение и горячие клавиши", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable({
    timeout: 15_000,
  });
  const settings = page.getByRole("button", { name: "Настройки" });

  await settings.click();
  await page.getByRole("menuitemradio", { name: "English" }).click();
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Русский" }).click();
  await page.keyboard.press("Escape");

  await settings.click();
  await page.getByRole("menuitem", { name: "Горячие клавиши" }).click();
  await expect(
    page.getByRole("dialog", { name: "Горячие клавиши" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await settings.click();
  await page.getByRole("menuitem", { name: "Обучение" }).click();
  await expect(page.getByRole("dialog", { name: "Обучение" })).toBeVisible();
});

test("контраст текста и акцентных кнопок в обеих темах", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Переключить тему" });
  await expect(trigger).toBeVisible();
  for (const theme of ["dark", "light"]) {
    if (theme === "light") await trigger.click();
    expect(await themeOf(page)).toBe(theme);
    await expect(page.locator("html")).not.toHaveClass(/changing-theme/);
    const contrast = await page.evaluate(() => {
      const css = getComputedStyle(document.documentElement);
      const luminance = (key: string) => {
        const hex = css.getPropertyValue("--" + key).trim();
        if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(key + " " + hex);
        const [r, g, b] = [1, 3, 5].map((i) => {
          const c = parseInt(hex.slice(i, i + 2), 16) / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const texts = [
        "text-primary",
        "text-secondary",
        "text-tertiary",
        "text-dim",
        "accent",
        "accent-hover",
        "success",
        "error",
        "warning",
        "info",
        "blue",
        "violet",
        "apricot",
      ];
      const pairs = texts.flatMap((text) =>
        [
          "bg-darkest",
          "bg-dark",
          "bg-medium",
          "bg-light",
          "bg-lighter",
          "bg-raised",
          "field",
          "surface",
          "hover",
          "hover-strong",
          "selection",
          "selection-hover",
        ].map((bg) => ({ text, bg })),
      );
      return [
        ...pairs,
        { text: "on-accent", bg: "accent" },
        { text: "on-accent", bg: "accent-hover" },
        { text: "danger-ink", bg: "danger-hover" },
      ].map(({ text, bg }) => {
        const a = luminance(text),
          b = luminance(bg);
        return {
          text,
          bg,
          ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        };
      });
    });
    expect(contrast.filter((pair) => pair.ratio < 4.5)).toEqual([]);
  }
});

test("наведение меняет фон поиска и инструментов без сдвига элементов", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".tiptap-prose")).toBeEditable();
  test.skip(
    !(await page.evaluate(() => matchMedia("(hover: hover)").matches)),
    "Устройство без наведения",
  );
  await page.evaluate(() => document.fonts.ready);
  for (const selector of [
    ".prompt-search",
    ".format-tool__button:enabled",
    ".toolbar__tree-toggle",
  ]) {
    const button = page.locator(selector).first();
    await expect(button).toBeVisible();
    const bounds = await button.boundingBox();
    const idle = await button.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    await button.hover();
    await expect(button).not.toHaveCSS("background-color", idle);
    expect(await button.boundingBox()).toEqual(bounds);
    await page.mouse.move(0, 0);
    await expect(button).toHaveCSS("background-color", idle);
  }
});
