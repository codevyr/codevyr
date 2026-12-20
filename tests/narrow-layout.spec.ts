import { test, expect, type Page } from '@playwright/test';
import {
  interceptGraphEndpoints,
  loadApp,
  setEditorQuery,
  submitQuery,
  waitForGraphNodeCount,
} from './test-utils';
import { SUBMIT_QUERY } from './mock-responses';

// Below 768 px the app is one tab set that fills the screen: every pane is
// a tab of it. From 768 px on, the wide layout, as before.

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 800 };
const PANES = ['Explorer', 'Query', 'Graph', 'Problems', 'Report', 'IR', 'Code'];

const visibleTabsets = (page: Page) => page.locator('.flexlayout__tabset:visible');
const tabButton = (page: Page, name: string) =>
  page.locator('.flexlayout__tab_button', { hasText: new RegExp(`^${name}$`) });
const selectedTab = (page: Page) => page.locator('.flexlayout__tab_button--selected');

/** Open a tab from the one strip: its button, or the strip's overflow menu. */
async function openTab(page: Page, name: string) {
  const button = tabButton(page, name);
  if (await button.isVisible()) {
    await button.click();
  } else {
    await page.locator('.flexlayout__tab_button_overflow').click();
    await page.locator('.flexlayout__popup_menu_item', { hasText: new RegExp(`^${name}$`) }).click();
  }
  await expect(selectedTab(page)).toHaveText(name);
}

/** Every console message React Flow writes, from now on. */
function collectReactFlowWarnings(page: Page): string[] {
  const messages: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('[React Flow]')) messages.push(message.text());
  });
  return messages;
}

async function currentQuery(page: Page) {
  return page.evaluate(() => (window as any).__asklGetQuery?.());
}

test.describe('narrow screen', () => {
  test.use({ viewport: PHONE });

  test('is one tab set at full width, with the editor first and every pane reachable', async ({ page }) => {
    await interceptGraphEndpoints(page);
    await loadApp(page);

    await expect(visibleTabsets(page)).toHaveCount(1);
    const box = await visibleTabsets(page).first().boundingBox();
    expect(box!.x).toBeLessThanOrEqual(1);
    expect(box!.width).toBeGreaterThanOrEqual(PHONE.width - 2);
    await expect(selectedTab(page)).toHaveText('Query');
    await expect(page.locator('.monaco-editor').first()).toBeVisible();

    for (const name of PANES) {
      await openTab(page, name);
      await expect(visibleTabsets(page)).toHaveCount(1);
    }
  });

  test('an answer comes forward at full width, and the query survives the width crossing the line', async ({ page }) => {
    await interceptGraphEndpoints(page);
    await loadApp(page);

    await page.locator('.monaco-editor').first().click();
    await setEditorQuery(page, SUBMIT_QUERY);
    await submitQuery(page);
    await waitForGraphNodeCount(page, 3);

    await expect(selectedTab(page)).toHaveText('Graph');
    const graph = page.locator('.react-flow').first();
    await expect(graph).toBeVisible();
    const graphBox = await graph.boundingBox();
    expect(graphBox!.width).toBeGreaterThanOrEqual(PHONE.width - 10);
    // Fitted to the pane it is shown in: the answer sits in its middle.
    await expect.poll(async () => {
      const node = await page.locator('.react-flow__node').first().boundingBox();
      return Math.abs(node!.x + node!.width / 2 - (graphBox!.x + graphBox!.width / 2));
    }).toBeLessThan(30);

    await page.setViewportSize(WIDE);
    await expect(visibleTabsets(page)).toHaveCount(4);
    await expect(page.locator('.monaco-editor').first()).toBeVisible();
    expect(await currentQuery(page)).toBe(SUBMIT_QUERY);
    await waitForGraphNodeCount(page, 3);

    await page.setViewportSize(PHONE);
    await expect(visibleTabsets(page)).toHaveCount(1);
    expect(await currentQuery(page)).toBe(SUBMIT_QUERY);
    await expect(selectedTab(page)).toHaveText('Graph');
    await waitForGraphNodeCount(page, 3);
  });

  test('the graph hidden behind the editor gives React Flow no size to complain about', async ({ page }) => {
    const warnings = collectReactFlowWarnings(page);
    await interceptGraphEndpoints(page);
    await loadApp(page);
    await expect(selectedTab(page)).toHaveText('Query');

    // Through the graph and away from it again, then a width crossing.
    await openTab(page, 'Graph');
    await expect(page.locator('.react-flow').first()).toBeVisible();
    await openTab(page, 'Query');
    await page.setViewportSize(WIDE);
    await expect(visibleTabsets(page)).toHaveCount(4);
    await page.setViewportSize(PHONE);
    await expect(visibleTabsets(page)).toHaveCount(1);

    expect(warnings).toEqual([]);
  });

  test('a failed query stays in the editor, and a problem shows its place in the editor', async ({ page }) => {
    await page.route('**/query**', (route) => route.fulfill({
      status: 400,
      contentType: 'text/plain',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: 'no such word',
    }));
    await loadApp(page);

    await page.locator('.monaco-editor').first().click();
    await setEditorQuery(page, '"x" nonsense');
    await submitQuery(page);
    await expect(selectedTab(page)).toHaveText('Query');

    await page.locator('.flexlayout__tab_button', { hasText: 'Problems (1)' }).click();
    await page.getByText('no such word').click();
    await expect(selectedTab(page)).toHaveText('Query');
    await expect(page.locator('.monaco-editor').first()).toBeVisible();
  });
});

test.describe('wide screen', () => {
  test.use({ viewport: WIDE });

  test('keeps the wide layout: explorer, editor over the answer tabs, code', async ({ page }) => {
    await interceptGraphEndpoints(page);
    await loadApp(page);

    const sets = visibleTabsets(page);
    await expect(sets).toHaveCount(4);
    const names = async (index: number) =>
      sets.nth(index).locator('.flexlayout__tab_button_content').allInnerTexts();
    expect(await names(0)).toEqual(['Explorer']);
    expect(await names(1)).toEqual(['Query']);
    expect(await names(2)).toEqual(['Graph', 'Problems', 'Report', 'IR']);
    expect(await names(3)).toEqual(['Code']);
    await expect(page.locator('.flexlayout__tab_button--selected')).toHaveText(['Explorer', 'Query', 'Graph', 'Code']);

    // An answer arrives beside the editor; nothing is selected for it.
    await page.locator('.monaco-editor').first().click();
    await setEditorQuery(page, SUBMIT_QUERY);
    await submitQuery(page);
    await waitForGraphNodeCount(page, 3);
    await expect(page.locator('.flexlayout__tab_button--selected')).toHaveText(['Explorer', 'Query', 'Graph', 'Code']);
  });

  test('the graph behind another answer tab keeps its view and gives React Flow nothing to complain about', async ({ page }) => {
    const warnings = collectReactFlowWarnings(page);
    await interceptGraphEndpoints(page);
    await loadApp(page);
    await page.locator('.monaco-editor').first().click();
    await setEditorQuery(page, SUBMIT_QUERY);
    await submitQuery(page);
    await waitForGraphNodeCount(page, 3);

    const viewport = page.locator('.react-flow__viewport');
    await page.locator('.react-flow__pane').hover();
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => viewport.getAttribute('style')).not.toBeNull();
    const before = await viewport.getAttribute('style');

    await tabButton(page, 'Problems').click();
    await expect(page.locator('.react-flow')).toHaveCount(0);
    await tabButton(page, 'Graph').click();
    await expect(viewport).toHaveAttribute('style', before!);

    expect(warnings).toEqual([]);
  });
});
