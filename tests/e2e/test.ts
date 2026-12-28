import { test as base, expect, type BrowserContext } from "@playwright/test";
export { expect, type Page, type Browser } from "@playwright/test";

// BrowserContext also observes uncaught exceptions from secondary pages,
// even if a test closes the page before its final assertion.
export function checkBrowserErrors(context: BrowserContext) {
  context.on("weberror", (event) => {
    const error = event.error();
    expect
      .soft(error.stack ?? error.message, "Unhandled browser error")
      .toBeUndefined();
  });
}
export const test = base.extend({
  context: async ({ context }, use) => {
    checkBrowserErrors(context);
    await use(context);
  },
});
