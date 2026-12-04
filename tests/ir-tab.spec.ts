import { test, expect, Page, Request } from '@playwright/test';
import { loadApp, setEditorQuery, skeletonFromFixture, submitQuery } from './test-utils';

// The IR tab asks the engine for the explanation of the last executed query
// (`/query?…&format=explain&sections=…`) and shows it as text: by default
// its IR part (`sections=ir`, computed from the query without running it),
// on its switch the IR and the execution (`sections=all`). The network is
// mocked (the dev server may run an engine that knows neither): the graph
// request answers a one-node skeleton (or a parse error for FAILING), the
// explain request answers text in the engine's two-part format.

const GOOD = '"kfree"';
const FAILING = 'loc("nonexistent_file.c", 1)';

const IR = [
  '== IR ==',
  '%1 = statement `"kfree"` line 1 : Set<Instance>',
  '     in       top level',
  '     role     required: names a start',
  'core %1',
  '',
].join('\n');

const ALL = [
  'askl explain',
  'query:',
  '   1 | "kfree"',
  '',
  IR,
  '== execution ==',
  'limits: read cap 1000, probe cap 1000, edge cap 0',
  '',
  'start of %1:',
  'probes:',
  '%2 = probe of %1, attempt 1, round 0: own words -> resolved : Set<Instance, whole> 1',
  '',
  'answer:',
  '     1 instance of 1 symbol',
  '',
].join('\n');

const FAILED_IR = [
  '== IR ==',
  '%1 = statement `loc("nonexistent_file.c", 1)` line 1 : Set<Instance>',
  '%2 = operand of %1: `loc("nonexistent_file.c", 1)`, materialised into a layer : Set<Instance>',
  'core %1',
  '',
].join('\n');

const FAILED_ALL = [
  'askl explain',
  'query:',
  '   1 | loc("nonexistent_file.c", 1)',
  '',
  FAILED_IR,
  '== execution ==',
  'limits: read cap 1000, probe cap 1000, edge cap 0',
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
      // The IR is computed without running the query: a query that would
      // fail is answered 200 with its IR; all of it runs it and fails.
      if (body === FAILING) {
        await route.fulfill(
          sections === 'all'
            ? { status: 400, contentType: 'text/plain', headers, body: FAILED_ALL }
            : { status: 200, contentType: 'text/plain', headers, body: FAILED_IR },
        );
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/plain',
        headers,
        body: sections === 'all' ? ALL : IR,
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
  await expect(page.getByText('Run a query to see its IR.')).toBeVisible();
  expect(explained).toHaveLength(0);
});

test('opening the IR tab after a run shows the IR alone', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);

  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('== IR ==');
  await expect(view).toContainText('core %1');
  await expect(view).not.toContainText('== execution ==');
  await expect(page.locator('#ir-sections option:checked')).toHaveText('IR');

  expect(explained).toHaveLength(1);
  const url = new URL(explained[0].url());
  expect(url.searchParams.get('format')).toBe('explain');
  expect(url.searchParams.get('sections')).toBe('ir');
  expect(url.searchParams.get('detail')).toBe('skeleton');
  expect(explained[0].postData()).toBe(GOOD);
});

test('switching Detail to IR and execution asks again with sections=all', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);
  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('== IR ==');

  const again = page.waitForRequest((r) => r.url().includes('sections=all'));
  await page.locator('#ir-sections').selectOption({ label: 'IR and execution' });
  await again;
  await expect(view).toContainText('askl explain');
  await expect(view).toContainText('== execution ==');

  expect(explained.map((r) => new URL(r.url()).searchParams.get('sections'))).toEqual([
    'ir',
    'all',
  ]);
});

test('a failed run shows its IR, and under IR and execution the IR then the error', async ({
  page,
}) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);
  await run(page, FAILING);

  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('materialised into a layer');
  await expect(view).not.toContainText('error:');
  await expect(view.locator('pre.text-red-600')).toHaveCount(0);

  await page.locator('#ir-sections').selectOption({ label: 'IR and execution' });
  await expect(view).toContainText('error:');
  // The editor draws spaces as non-breaking ones.
  const text = ((await view.textContent()) ?? '').replaceAll('\u00a0', ' ');
  expect(text.indexOf('== IR ==')).toBeGreaterThanOrEqual(0);
  expect(text.indexOf('== IR ==')).toBeLessThan(text.indexOf('error:'));
  await expect(view.locator('pre.text-red-600')).toHaveCount(0);

  expect(explained.map((r) => [r.postData(), new URL(r.url()).searchParams.get('sections')])).toEqual([
    [FAILING, 'ir'],
    [FAILING, 'all'],
  ]);
});
