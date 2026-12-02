import { test, expect, Page } from '@playwright/test';
import {
  ensureEditorApis,
  ensureGraphApis,
  loadApp,
  setEditorQuery,
  submitQuery,
  waitForGraphNodeCount,
} from './test-utils';

// The report: `"drm_gem_prime_import"` with no project finds two symbols of
// that name, the kernel's function and the declaration another project sees
// in the distribution's headers. They merge into one node, and its hover
// listed the first symbol only: one declaration, "1 of 1 shown", nothing to
// load, and no definition.
const node = (id: string) => ({
  id,
  symbol_ids: [id],
  label: 'drm_gem_prime_import',
  symbol_type: 'Function',
  is_directory: false,
  instance_count: 1,
  parent_symbol: null,
  query_statements: [],
});

const skeleton = {
  nodes: [node('200_KERNEL'), node('100_HEADERS')],
  edges: [],
  has_edges: [],
  warnings: [],
  truncated: false,
  total_symbols: 2,
  edges_truncated: [],
};

const instance = (id: string, instance_type: string, path: string, start_offset: number) => ({
  id,
  instance_type,
  object_id: `obj_${path}`,
  path,
  project_id: '1',
  start_offset,
  end_offset: start_offset + 10,
});

const pages: Record<string, unknown> = {
  '100_HEADERS': {
    rows: [instance('h1', 'declaration', 'headers/drm_prime.h', 0)],
    next: null,
    total: 1,
  },
  '200_KERNEL': {
    rows: [
      instance('k1', 'declaration', 'linux/drm_prime.h', 0),
      instance('k2', 'documentation', 'linux/drm_prime.c', 0),
      instance('k3', 'definition', 'linux/drm_prime.c', 20),
      instance('k4', 'declaration', 'linux/drm_prime.c', 40),
    ],
    next: null,
    total: 4,
  },
};

async function intercept(page: Page, requests: string[]) {
  await page.route('**/query**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(skeleton) });
  });
  await page.route('**/source/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'int x;\n' });
  });
  await page.route('**/v1/symbol/**/instances**', async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    const symbol = url.pathname.split('/')[3];
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pages[symbol]) });
  });
}

test('a node merged by name lists the instances of every symbol it covers', async ({ page }) => {
  const requests: string[] = [];
  await intercept(page, requests);
  await loadApp(page);
  await ensureEditorApis(page);
  await page.locator('.monaco-editor').click();
  await setEditorQuery(page, '"drm_gem_prime_import"');
  await submitQuery(page);
  // Two symbols of one name at the top level are one node.
  await waitForGraphNodeCount(page, 1);
  await ensureGraphApis(page);

  await page.locator('[data-testid="graph-node-100_HEADERS"]').click({ button: 'right' });
  const menu = page.locator('[data-testid="context-menu-node-100_HEADERS"]');
  await expect(menu).toBeVisible();

  await expect(page.locator('[data-testid="instance-row-h1"]')).toBeVisible();
  // The definition is the other symbol's.
  await expect(page.locator('[data-testid="instance-row-k3"]')).toBeVisible();
  await expect(menu).toContainText('Definition');
  await expect(page.locator('[data-testid="load-instances-row"]')).toContainText('5 of 5 shown');
  await expect(page.locator('[data-testid="load-instances-more"]')).not.toBeAttached();
  expect(requests).toEqual(['/v1/symbol/100_HEADERS/instances', '/v1/symbol/200_KERNEL/instances']);
});
