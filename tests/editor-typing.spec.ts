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

// A string literal typed key by key is in the text exactly as typed: a quote
// that opens a string gets its closing partner, and the quote typed to close
// the string closes it (over the partner, or alone when there is none). Which
// of the two a quote is, the language's own grammar says, whatever character
// stands before it (`g"…"`: the quote right after the word character `g`).
test.describe('typing a string literal in the query editor', () => {
  for (const text of [
    '"a"',
    'g"a*"',
    'g"vfs_*"',
    'func("a")',
    'file(g"*.h")',
    '"a" { "b" }',
    '"printing" { g"x_*" }',
  ]) {
    test(`\`${text}\` typed key by key is the text`, async ({ page }) => {
      await loadApp(page);
      await typeIntoEmptyEditor(page, text);
      expect(await editorText(page)).toBe(text);
    });
  }

  test('a quote typed right before existing text opens a string and adds nothing', async ({ page }) => {
    await loadApp(page);
    await setEditorQuery(page, 'vfs_read" { }');
    await page.locator('.monaco-editor').first().click();
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.type('"');
    expect(await editorText(page)).toBe('"vfs_read" { }');
  });

  test('a quote typed after a word that ends an open string closes it and adds nothing', async ({ page }) => {
    await loadApp(page);
    for (const [before, typed] of [['g"vfs_read', '" { }'], ['"printing', '" { }'], ['g"x_*', '"']]) {
      await setEditorQuery(page, before);
      await page.locator('.monaco-editor').first().click();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type(typed);
      expect(await editorText(page)).toBe(before + typed);
    }
  });

  test('a quote or a bracket typed in an empty place gets its closing partner', async ({ page }) => {
    await loadApp(page);
    for (const [open, pair] of [['"', '""'], ['{', '{}'], ['(', '()'], ['[', '[]']]) {
      await typeIntoEmptyEditor(page, open);
      expect(await editorText(page)).toBe(pair);
    }
  });

  test('a quote typed over a selection surrounds it', async ({ page }) => {
    await loadApp(page);
    await setEditorQuery(page, 'vfs_read');
    await page.locator('.monaco-editor').first().click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('"');
    expect(await editorText(page)).toBe('"vfs_read"');
  });
});
