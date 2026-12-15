import { test, expect, Page } from '@playwright/test';
import { SUBMIT_QUERY } from './mock-responses';
import {
  interceptGraphEndpoints,
  languageDocument,
  loadApp,
  setEditorQuery,
  submitQuery,
  waitForGraphNodeCount,
} from './test-utils';

// The editor colours askl text with the grammar the engine serves
// (`GET /v1/language`). Without it the text is uncoloured and everything else
// works; the editor asks again each time a query is run.

/**
 * How many token colours (`mtk*`) the query editor's text is drawn in;
 * brackets are coloured by pair apart from the grammar, and not counted.
 */
async function colours(page: Page): Promise<number> {
  return page.evaluate(() => {
    const editor = document.querySelector('.monaco-editor');
    const spans = editor ? editor.querySelectorAll('.view-lines .view-line span span') : [];
    const tokens = Array.from(spans, (span) => Array.from(span.classList).find((c) => c.startsWith('mtk')));
    return new Set(tokens).size;
  });
}

const QUERY = 'func "main" { calls "cli.Run" }';

test('colours a query once the language arrives', async ({ page }) => {
  await loadApp(page);
  await setEditorQuery(page, QUERY);
  await expect.poll(() => colours(page)).toBeGreaterThan(1);
  const word = page.locator('.monaco-editor').first().locator('.view-line span span', { hasText: /^calls$/ });
  await expect(word.first()).toBeVisible();
});

test('uncoloured while the language cannot be had, a query still runs, coloured once it is answered', async ({ page }) => {
  let answering = false;
  let asked = 0;
  await page.route('**/v1/language', async route => {
    asked += 1;
    if (!answering) {
      await route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, body: 'unavailable' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: languageDocument,
    });
  });
  await interceptGraphEndpoints(page);
  await loadApp(page, { language: false });
  await expect.poll(() => asked).toBeGreaterThan(0);

  await setEditorQuery(page, SUBMIT_QUERY);
  await page.locator('.monaco-editor').first().click();
  expect(await colours(page)).toBe(1);

  // The query runs without the language, and asks for it again.
  const before = asked;
  await submitQuery(page);
  await waitForGraphNodeCount(page, 3);
  await expect.poll(() => asked).toBeGreaterThan(before);
  expect(await colours(page)).toBe(1);

  // The engine answers again: the next run colours the text.
  answering = true;
  await submitQuery(page);
  await expect.poll(() => colours(page)).toBeGreaterThan(1);
});
