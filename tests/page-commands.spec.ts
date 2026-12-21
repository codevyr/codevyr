import { test, expect, Page } from '@playwright/test';
import {
  ensureGraphApis,
  loadApp,
  setEditorQuery,
  setupGraph,
  skeletonFromFixture,
  submitQuery,
  tapGraphNodeAndWaitForSource,
} from './test-utils';

// A key typed in a text field stays in the field; the page's commands run from
// any focus (`src/app/lib/text_field.ts`, `src/app/lib/page_commands.ts`).
// Ctrl+S saves the query to a file and Ctrl+O opens one, wherever the focus
// is, and the browser's own action for the key (Save page as, Open file) never
// runs.
//
// The file pickers cannot be shown in headless Chromium: each is replaced by a
// stub that writes a mark and answers as a user who cancelled (an AbortError).
// A capture listener on the window, added before the app's, reads whether the
// browser's action was prevented once every listener has run.

async function stubPickers(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__pickers = [] as string[];
    w.__defaults = [] as string[];
    w.__unhandled = [] as string[];
    const cancel = (mark: string) => async () => {
      w.__pickers.push(mark);
      throw new DOMException('The user aborted a request.', 'AbortError');
    };
    w.showSaveFilePicker = cancel('save');
    w.showOpenFilePicker = cancel('open');
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'o')) {
        setTimeout(() => w.__defaults.push(e.defaultPrevented ? 'prevented' : 'default'), 0);
      }
    }, true);
    window.addEventListener('unhandledrejection', (e) => {
      w.__unhandled.push(String((e as PromiseRejectionEvent).reason));
    });
  });
}

async function log(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    return { pickers: w.__pickers, defaults: w.__defaults, unhandled: w.__unhandled };
  });
}

async function resetLog(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    w.__pickers.length = 0;
    w.__defaults.length = 0;
    w.__unhandled.length = 0;
  });
}

/** Press each command once and check it ran once, quietly, with the browser's action prevented. */
async function expectCommandsRun(page: Page, focused: () => Promise<void>) {
  for (const [key, mark] of [['s', 'save'], ['o', 'open']] as const) {
    await resetLog(page);
    await page.keyboard.press(`ControlOrMeta+${key}`);
    await expect.poll(() => log(page)).toEqual({
      pickers: [mark],
      defaults: ['prevented'],
      unhandled: [],
    });
    await focused();
  }
}

function nodeWrapper(page: Page, nodeId: string) {
  return page.locator(`[data-testid="graph-node-${nodeId}"]`).locator('..');
}

async function isNodeSelected(page: Page, nodeId: string): Promise<boolean> {
  return page.evaluate((id) => {
    const wrapper = document.querySelector(`[data-testid="graph-node-${id}"]`)?.closest('.react-flow__node');
    return wrapper?.classList.contains('selected') ?? false;
  }, nodeId);
}

async function focusSearch(page: Page) {
  await page.locator('.react-flow__pane').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('Control+f');
  await expect(page.locator('.graph-search-input')).toBeFocused();
}

test.describe('Ctrl+S and Ctrl+O run from any focus', () => {
  test('in the query editor', async ({ page }) => {
    await stubPickers(page);
    await setupGraph(page);
    const editor = page.locator('.monaco-editor').first();
    await editor.click();
    await expectCommandsRun(page, async () => {
      await expect(editor).toHaveClass(/focused/);
    });
  });

  test('in the graph search field', async ({ page }) => {
    await stubPickers(page);
    await setupGraph(page);
    await focusSearch(page);
    await expectCommandsRun(page, async () => {
      await expect(page.locator('.graph-search-input')).toBeFocused();
    });
  });

  test('in the code viewer', async ({ page }) => {
    await stubPickers(page);
    await setupGraph(page);
    await tapGraphNodeAndWaitForSource(page, '4', '4');
    const viewer = page.locator('.monaco-editor').last();
    await expect(viewer).toContainText('func');
    await viewer.click();
    await expectCommandsRun(page, async () => {
      await expect(viewer).toHaveClass(/focused/);
    });
  });

  test('in the report viewer', async ({ page }) => {
    await stubPickers(page);
    await page.route('**/query**', async (route) => {
      const headers = { 'Access-Control-Allow-Origin': '*' };
      if (new URL(route.request().url()).searchParams.get('format') === 'markdown') {
        await route.fulfill({ status: 200, contentType: 'text/plain', headers, body: '# kfree report\n' });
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
    await page.locator('.monaco-editor').first().click();
    await setEditorQuery(page, '"kfree"');
    await submitQuery(page);
    await page.locator('.flexlayout__tab_button', { hasText: /^Report$/ }).click();
    const report = page.locator('.monaco-editor', { hasText: 'kfree report' });
    await expect(report).toBeVisible();
    await report.click();
    await expectCommandsRun(page, async () => {
      await expect(report).toHaveClass(/focused/);
    });
  });

  test('on the graph', async ({ page }) => {
    await stubPickers(page);
    await setupGraph(page);
    await ensureGraphApis(page);
    await nodeWrapper(page, '4').click();
    await expectCommandsRun(page, async () => {});
  });

  test('with an empty query nothing is saved, and the browser does not save the page', async ({ page }) => {
    await stubPickers(page);
    await loadApp(page);
    await page.locator('.monaco-editor').first().click();
    await setEditorQuery(page, '');
    await resetLog(page);
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => log(page)).toEqual({ pickers: [], defaults: ['prevented'], unhandled: [] });
  });

  test('a plain `s` or `o` typed in the editor and in the search field is text', async ({ page }) => {
    await stubPickers(page);
    await setupGraph(page);
    await setEditorQuery(page, '');
    await page.locator('.monaco-editor').first().click();
    await page.keyboard.type('so');
    expect(await page.evaluate(() => (window as any).__asklGetQuery())).toBe('so');

    await focusSearch(page);
    await page.keyboard.type('so');
    await expect(page.locator('.graph-search-input')).toHaveValue('so');
    expect((await log(page)).pickers).toEqual([]);
  });
});

// The graph library decides the press and the release of a key separately and
// keeps a key it saw pressed but not released as held: Shift alone then no
// longer adds to the selection. A command's press and its release are both
// the page's, so none of them is left half-seen.
test.describe('after a command the graph still reads Shift', () => {
  for (const [where, focus] of [
    ['the query editor', async (page: Page) => { await page.locator('.monaco-editor').first().click(); }],
    ['the graph search field', focusSearch],
    ['the graph', async (page: Page) => { await page.locator('.react-flow__pane').click({ position: { x: 2, y: 2 } }); }],
  ] as const) {
    test(`Shift+click adds to the selection and a click selects one node after Ctrl+S and Ctrl+O in ${where}`, async ({ page }) => {
      await stubPickers(page);
      await setupGraph(page);
      await focus(page);
      await page.keyboard.press('ControlOrMeta+s');
      await page.keyboard.press('ControlOrMeta+o');
      await expect.poll(async () => (await log(page)).pickers).toEqual(['save', 'open']);
      await page.keyboard.press('Escape');

      await nodeWrapper(page, '4').click();
      await expect.poll(() => isNodeSelected(page, '4')).toBe(true);
      await nodeWrapper(page, '22').click({ modifiers: ['Shift'] });
      await expect.poll(() => isNodeSelected(page, '4')).toBe(true);
      await expect.poll(() => isNodeSelected(page, '22')).toBe(true);

      await nodeWrapper(page, '1').click();
      await expect.poll(() => isNodeSelected(page, '1')).toBe(true);
      await expect.poll(() => isNodeSelected(page, '4')).toBe(false);
      await expect.poll(() => isNodeSelected(page, '22')).toBe(false);
    });
  }
});
