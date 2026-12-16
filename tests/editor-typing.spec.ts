import { test, expect, Page } from '@playwright/test';
import { loadApp, setEditorQuery, setupGraph, toolbarButton } from './test-utils';

// A key typed in an editor stays in the editor. The other specs set the
// editor's text through its model, so a key lost on the way from the keyboard
// is caught only here.
//
// The graph and the app listen for keys on the whole document (Space pans the
// graph, `v` and `h` choose its mode) and leave a key alone when it goes to a
// text field. In Chromium the editor's text field is
// an element they do not know as one, so the editor keeps its keys itself
// (`src/app/lib/editor_keys.ts`). The modifier keys still pass: Shift+click
// in the graph while an editor has the focus is checked in
// `multi-selection.spec.ts`.

async function editorText(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__asklGetQuery());
}

async function typeIntoEmptyEditor(page: Page, text: string) {
  await setEditorQuery(page, '');
  await page.locator('.monaco-editor').first().click();
  await page.keyboard.type(text);
}

test.describe('typing in the query editor', () => {
  test('a typed space is in the text', async ({ page }) => {
    await loadApp(page);
    await typeIntoEmptyEditor(page, 'a b  c');
    expect(await editorText(page)).toBe('a b  c');
  });

  test('a typed space is in the text while a graph is drawn', async ({ page }) => {
    await setupGraph(page);
    await typeIntoEmptyEditor(page, 'a b  c');
    expect(await editorText(page)).toBe('a b  c');
  });

  test('a typed `v` does not switch the graph to its select mode', async ({ page }) => {
    await setupGraph(page);
    await expect(toolbarButton(page, 'Hand')).toHaveClass(/toolbar-btn-active/);
    await typeIntoEmptyEditor(page, 'v');
    expect(await editorText(page)).toBe('v');
    await expect(toolbarButton(page, 'Hand')).toHaveClass(/toolbar-btn-active/);
  });
});
