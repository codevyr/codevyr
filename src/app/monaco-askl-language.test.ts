import { describe, it, expect } from 'vitest';
import { registerAskl } from './monaco-askl-language';

type Rule = [RegExp, unknown, ...unknown[]] | { include: string };

/** What `registerAskl` hands to Monaco, captured by a stand-in. */
function capture() {
  const got: {
    tokenizer?: Record<string, Rule[]>;
    completion?: { triggerCharacters: string[]; provideCompletionItems: (m: unknown, p: unknown) => { suggestions: { label: string; insertText: string; detail?: string }[] } };
    hover?: { provideHover: (m: unknown, p: unknown) => { contents: { value: string }[] } | null };
  } = {};
  class Range {
    constructor(public a: number, public b: number, public c: number, public d: number) {}
  }
  const fake = {
    Range,
    languages: {
      register: () => {},
      setLanguageConfiguration: () => {},
      setMonarchTokensProvider: (_id: string, def: { tokenizer: Record<string, Rule[]> }) => {
        got.tokenizer = def.tokenizer;
      },
      registerCompletionItemProvider: (_id: string, provider: typeof got.completion) => {
        got.completion = provider;
      },
      registerHoverProvider: (_id: string, provider: typeof got.hover) => {
        got.hover = provider;
      },
      registerDocumentFormattingEditProvider: () => {},
      CompletionItemKind: { Function: 1, Operator: 2, Keyword: 3, Snippet: 4 },
      CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
    },
  };
  registerAskl(fake as unknown as typeof import('monaco-editor'));
  return got;
}

/** The token the first rule of `state` that matches at the start of `text` gives. */
function tokenOf(tokenizer: Record<string, Rule[]>, state: string, text: string): unknown {
  for (const rule of tokenizer[state]) {
    if (!Array.isArray(rule)) continue;
    const [re, action] = rule;
    const m = new RegExp(`^(?:${re.source})`).exec(text);
    if (m && m[0].length > 0) {
      return typeof action === 'object' && action !== null && 'token' in action
        ? (action as { token: unknown }).token
        : action;
    }
  }
  return undefined;
}

const model = (word: string) => ({
  getWordUntilPosition: () => ({ word, startColumn: 1, endColumn: 1 + word.length }),
  getWordAtPosition: () => ({ word, startColumn: 1, endColumn: 1 + word.length }),
});
const position = { lineNumber: 1, column: 1 };

describe('askl language: forced is a statement word', () => {
  it('highlights `forced` as a word and no `!"…"` form', () => {
    const { tokenizer } = capture();
    expect(tokenOf(tokenizer!, 'root', 'forced "x"')).toBe('keyword');
    expect(tokenOf(tokenizer!, 'root', '!"x"')).toBeUndefined();
    expect(tokenizer!.forcedString).toBeUndefined();
  });

  it('highlights the words in `forced( … )` and the `and` between them', () => {
    const { tokenizer } = capture();
    expect(tokenOf(tokenizer!, 'inCall', 'calls and writes)')).toBe('keyword');
    expect(tokenOf(tokenizer!, 'inCall', 'and writes)')).toBe('keyword.operator');
    expect(tokenOf(tokenizer!, 'inCall', 'holds)')).toBe('keyword');
  });

  it('completes `forced` and `forced(calls)`, and never `!"…"`', () => {
    const { completion } = capture();
    expect(completion!.triggerCharacters).not.toContain('!');
    const suggestions = completion!.provideCompletionItems(model('forc'), position).suggestions;
    const texts = suggestions.map((s) => s.insertText);
    expect(texts).toContain('forced "${1:name}"');
    expect(texts).toContain('forced(${1:calls}) "${2:name}"');
    expect(texts.some((t) => t.includes('!"'))).toBe(false);
    expect(texts.some((t) => t.includes('forced='))).toBe(false);
  });

  it('explains `forced` on hover', () => {
    const { hover } = capture();
    const said = hover!.provideHover(model('forced'), position);
    expect(said?.contents.map((c) => c.value).join(' ')).toContain('no condition');
    expect(hover!.provideHover(model('!'), position)).toBeNull();
  });
});

describe('askl language: one expression per kind per statement', () => {
  const detailOf = (word: string) =>
    capture()
      .completion!.provideCompletionItems(model(word), position)
      .suggestions.find((s) => s.label === word)?.detail ?? '';

  it('says `or` joins any kinds, and no longer one dimension or anchors only', () => {
    const or = detailOf('or');
    expect(or).toContain('any kinds');
    expect(or).not.toContain('one dimension');
  });

  it('says `and` is what side by side means across kinds', () => {
    expect(detailOf('and')).toContain('side by side');
  });

  it('explains on hover that a statement holds one expression of each kind', () => {
    const { hover } = capture();
    for (const word of ['or', 'and']) {
      const said = hover!.provideHover(model(word), position);
      const text = said?.contents.map((c) => c.value).join(' ') ?? '';
      expect(text).toContain('one expression of each kind');
      expect(text).toContain('"a" or "b"');
    }
  });
});
