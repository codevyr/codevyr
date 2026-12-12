import { test, expect } from '@playwright/test';
import { loadApp, setEditorQuery, skeletonFromFixture, submitQuery } from './test-utils';

// The Report tab asks the engine for the report of the last successful run
// (`/query?format=markdown&projection=…`). Running the same text again is a
// new run: the index or the server may have changed, so it asks again.

const GOOD = '"kfree"';

test('running the same text again asks for the report again and shows the new one', async ({ page }) => {
  const reported: string[] = [];
  await page.route('**/query**', async (route) => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (new URL(request.url()).searchParams.get('format') === 'markdown') {
      reported.push(request.postData() ?? '');
      await route.fulfill({
        status: 200,
        contentType: 'text/plain',
        headers,
        body: `# kfree report ${reported.length}\n`,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers,
      body: JSON.stringify(
        skeletonFromFixture({ nodes: [{ id: '1', label: 'kfree', symbol_instances: [] }] }),
      ),
    });
  });
  await loadApp(page);

  const run = async () => {
    await page.locator('.monaco-editor').first().click();
    await setEditorQuery(page, GOOD);
    await submitQuery(page);
  };
  await run();
  await page.locator('.flexlayout__tab_button', { hasText: /^Report$/ }).click();
  await expect(page.getByText('kfree report 1')).toBeVisible();

  await run();
  await expect(page.getByText('kfree report 2')).toBeVisible();
  expect(reported).toEqual([GOOD, GOOD]);
});
