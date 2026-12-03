import { test, expect, Page, Request } from '@playwright/test';
import { loadApp, setEditorQuery, skeletonFromFixture, submitQuery } from './test-utils';

// The IR tab asks the engine for the explanation of the last executed query
// (`/query?…&format=explain&sections=…`) and shows it as text. The network
// is mocked: the graph request answers a one-node skeleton (or a parse error
// for FAILING), the explain request answers text that names its sections.

const GOOD = '"kfree"';
const FAILING = 'loc("nonexistent_file.c", 1)';

const PLAN = [
  'statements:',
  '%1 = statement `"kfree"` line 1 : Set<Instance, whole> 1 (1 symbol)',
  '',
  'where SQL ends:',
  'core %1; root %1, the smallest whole statement (1)',
  '',
].join('\n');

const ALL = `askl explain\nlimits: read cap 1000, probe cap 1000, edge cap 0\nquery:\n   1 | "kfree"\n\n${PLAN}\nprobes:\n%2 = probe of %1\n\nanswer:\n     1 instance of 1 symbol\n`;

const FAILED_PLAN = [
  'statements:',
  '%1 = statement `loc("nonexistent_file.c", 1)` line 1 : no selection',
  '',
  'error:',
  "       = loc: no file matching 'nonexistent_file.c' found in index",
  '',
].join('\n');

/** Mock `/query`; returns the explain requests made, in order. */
async function mockQuery(page: Page): Promise<Request[]> {
  const explained: Request[] = [];
  await page.route('**/query**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postData() ?? '';
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (url.searchParams.get('format') === 'explain') {
      explained.push(request);
      const sections = url.searchParams.get('sections');
      if (body === FAILING) {
        await route.fulfill({ status: 400, contentType: 'text/plain', headers, body: FAILED_PLAN });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/plain',
        headers,
        body: sections === 'all' ? ALL : PLAN,
      });
      return;
    }
    if (body === FAILING) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        headers,
        body: JSON.stringify({ message: "loc: no file matching 'nonexistent_file.c' found in index" }),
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
  return explained;
}

async function openIrTab(page: Page) {
  await page.locator('.flexlayout__tab_button', { hasText: /^IR$/ }).click();
}

async function run(page: Page, query: string) {
  await page.locator('.monaco-editor').first().click();
  await setEditorQuery(page, query);
  await submitQuery(page);
}

test('before any run the IR tab says to run a query', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await openIrTab(page);
  await expect(page.getByText('Run a query to see its plan.')).toBeVisible();
  expect(explained).toHaveLength(0);
});

test('opening the IR tab after a run shows the plan', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);

  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('statements:');
  await expect(view).toContainText('where SQL ends:');
  await expect(view).not.toContainText('probes:');

  expect(explained).toHaveLength(1);
  const url = new URL(explained[0].url());
  expect(url.searchParams.get('format')).toBe('explain');
  expect(url.searchParams.get('sections')).toBe('plan');
  expect(url.searchParams.get('detail')).toBe('skeleton');
  expect(explained[0].postData()).toBe(GOOD);
});

test('switching Detail to everything asks again with sections=all', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);
  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('statements:');

  const again = page.waitForRequest((r) => r.url().includes('sections=all'));
  await page.locator('#ir-sections').selectOption('all');
  await again;
  await expect(view).toContainText('askl explain');
  await expect(view).toContainText('probes:');

  expect(explained.map((r) => new URL(r.url()).searchParams.get('sections'))).toEqual([
    'plan',
    'all',
  ]);
});

test('a failed run shows the failed query\'s explanation, not an error', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);
  await run(page, FAILING);

  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('no selection');
  await expect(view).toContainText('error:');
  await expect(view.locator('pre.text-red-600')).toHaveCount(0);

  expect(explained).toHaveLength(1);
  expect(explained[0].postData()).toBe(FAILING);
});
