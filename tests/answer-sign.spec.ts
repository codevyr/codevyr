import { test, expect, type Page } from '@playwright/test';
import { loadApp, setEditorQuery, skeletonFromFixture, submitQuery, waitForGraphNodeCount } from './test-utils';

// An answer that shows only part says so above the graph, in the engine's
// words or as how many the Report lists; a tap opens the Report. A whole
// answer shows no sign.

const READ_CUT =
  'at least 1001 symbols in `func`: the read that found them stopped at its limit, so each is a true match and there may be more. Narrow it with a name or glob, a type filter, `hide(...)`, `project(...)`, or fewer hops';

const BUDGET =
  '2 of at least 1002 symbols in `func` are shown — narrow with a type filter (`{ func }`), `hide(...)`, `project(...)`, or fewer hops';

const REPORT = '# Warnings\n- ' + READ_CUT + ' (line 1)\n- ' + BUDGET + ' (line 1)\n';

const FIXTURE = {
  nodes: [
    { id: '1', label: 'amdgpu_init', symbol_instances: [] },
    { id: '2', label: 'amdgpu_fini', symbol_instances: [] },
  ],
};

const warning = {
  message: READ_CUT,
  location: { Span: [0, 4] },
  line_col: { Span: [[1, 1], [1, 5]] },
  path: null,
  line: 'func',
};

/** The result budget's sentence: a warning like any other, at the statement it cut. */
const budget = { ...warning, message: BUDGET };

/** Answer the graph's query with `envelope` over the fixture's skeleton. */
async function routeAnswer(page: Page, envelope: Record<string, unknown>) {
  await page.route('**/query**', async (route) => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (new URL(request.url()).searchParams.get('format') === 'markdown') {
      await route.fulfill({ status: 200, contentType: 'text/plain', headers, body: REPORT });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers,
      body: JSON.stringify({ ...skeletonFromFixture(FIXTURE), ...envelope }),
    });
  });
}

async function run(page: Page) {
  await page.locator('.monaco-editor').first().click();
  await setEditorQuery(page, 'mod("amdgpu") { func }');
  await submitQuery(page);
  await waitForGraphNodeCount(page, 2);
}

test('an answer cut by its budget and its read counts the Report\'s warnings, and a tap opens the Report', async ({ page }) => {
  await routeAnswer(page, { warnings: [warning, budget], truncated: true, incomplete: true, total_symbols: 1002 });
  await loadApp(page);
  await run(page);

  const sign = page.getByTestId('graph-answer-sign');
  await expect(sign).toBeVisible();
  await expect(sign).toHaveText('Partial answer: 2 warnings in the Report');

  await sign.click();
  await expect(page.locator('.flexlayout__tab_button--selected', { hasText: /^Report$/ })).toBeVisible();
  await expect(page.getByText('2 of at least 1002 symbols in `func` are shown')).toBeVisible();
});

test('an answer whose read was cut shows the engine\'s sentence', async ({ page }) => {
  await routeAnswer(page, { warnings: [warning], truncated: false, incomplete: true, total_symbols: 2 });
  await loadApp(page);
  await run(page);

  await expect(page.getByTestId('graph-answer-sign')).toHaveText(READ_CUT);
});

test('an answer cut by its budget shows the engine\'s sentence', async ({ page }) => {
  await routeAnswer(page, { warnings: [budget], truncated: true, total_symbols: 1002 });
  await loadApp(page);
  await run(page);

  await expect(page.getByTestId('graph-answer-sign')).toHaveText(BUDGET);
});

test('the sign opens the Report after the Report tab was closed', async ({ page }) => {
  await routeAnswer(page, { warnings: [budget], truncated: true, total_symbols: 25 });
  await loadApp(page);
  await page.locator('.flexlayout__tab_button', { hasText: /^Report$/ }).click();
  await page.locator('.flexlayout__tab_button--selected', { hasText: /^Report$/ })
    .locator('.flexlayout__tab_button_trailing').click();
  await expect(page.locator('.flexlayout__tab_button', { hasText: /^Report$/ })).toHaveCount(0);
  await page.locator('.flexlayout__tab_button', { hasText: /^Graph$/ }).click();
  await run(page);

  const sign = page.getByTestId('graph-answer-sign');
  await expect(sign).toHaveText(BUDGET);
  await sign.click();
  await expect(page.locator('.flexlayout__tab_button--selected', { hasText: /^Report$/ })).toBeVisible();
});

test('a whole answer shows no sign', async ({ page }) => {
  await routeAnswer(page, { warnings: [], truncated: false, total_symbols: 2 });
  await loadApp(page);
  await run(page);

  await expect(page.getByTestId('graph-answer-sign')).toHaveCount(0);
});

test('at phone width the sign is one line in the viewport and the page does not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await routeAnswer(page, { warnings: [warning], truncated: false, incomplete: true, total_symbols: 2 });
  await loadApp(page);
  await run(page);

  const sign = page.getByTestId('graph-answer-sign');
  await expect(sign).toBeInViewport();
  const box = await sign.boundingBox();
  expect(box?.height ?? 0).toBeLessThan(30);
  const overflow = await page.evaluate(() => ({
    bodyScrollH: document.body.scrollHeight,
    bodyScrollW: document.body.scrollWidth,
    viewportH: window.innerHeight,
    viewportW: window.innerWidth,
  }));
  expect(overflow.bodyScrollH).toBeLessThanOrEqual(overflow.viewportH);
  expect(overflow.bodyScrollW).toBeLessThanOrEqual(overflow.viewportW);
});
