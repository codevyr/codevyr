import { test, expect, Page } from '@playwright/test';
import { loadApp, setEditorQuery } from './test-utils';

// The editor helps with every word it colours: a word is offered while it is
// typed and explained on hover. Some words (`symbol`, `nested`, `limits`,
// `layer`, `func`) are checked here in the real editor; the
// texts themselves are checked in `src/app/monaco-askl-language.test.ts`.

/** Puts the caret at the end of `query` in the query editor. */
async function typeInEditor(page: Page, query: string) {
  await setEditorQuery(page, '');
  await page.locator('.monaco-editor').first().click();
  await page.keyboard.type(query);
}

test.describe('editor help for the words of the language', () => {
  test.beforeEach(async ({ page }) => {
    await loadApp(page);
  });

  for (const [typed, word] of [['sym', 'symbol'], ['nes', 'nested'], ['lim', 'limits'], ['lay', 'layer']]) {
    test(`offers \`${word}\` while it is typed`, async ({ page }) => {
      await typeInEditor(page, `"a" ${typed}`);
      await page.keyboard.press('Control+Space');
      const offered = page.locator('.suggest-widget .monaco-list-row', { hasText: word });
      await expect(offered.first()).toBeVisible();
    });
  }

  test('explains `symbol` on hover', async ({ page }) => {
    await setEditorQuery(page, '"a" symbol { nested }');
    const token = page.locator('.monaco-editor .view-line span span', { hasText: /^symbol$/ });
    await token.first().hover();
    await expect(page.locator('.monaco-hover:not(.hidden)')).toContainText('stands for instances');
  });

  test('explains the type word `func` on hover', async ({ page }) => {
    await setEditorQuery(page, '"a" { func }');
    const token = page.locator('.monaco-editor .view-line span span', { hasText: /^func$/ });
    await token.first().hover();
    await expect(page.locator('.monaco-hover:not(.hidden)')).toContainText('Function symbols');
  });
});
