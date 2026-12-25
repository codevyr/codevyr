import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
// Monaco's own compiler of a Monarch definition: the rules run here as the
// editor runs them.
import { compile } from 'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js';
import { applyLanguage, loadAsklLanguage, registerAskl, servedWords, type LanguageDocument } from './monaco-askl-language';
// The tests' snapshot of the engine's document (`GET /v1/language`),
// refreshed with `npm run language:snapshot`; the app never imports it.
import snapshot from '../../tests/mock/language.json';

const DOCUMENT = snapshot as unknown as LanguageDocument;

/** A compiled rule: its regex, and its action (a token, an action object, or `cases`). */
type Compiled = {
  resolveRegex: (state: string) => RegExp;
  action: unknown;
};

/** A stand-in for Monaco that records what is handed to it. */
function fakeMonaco() {
  const got: {
    tokenizer?: Record<string, Compiled[]>;
    completion?: { triggerCharacters: string[]; provideCompletionItems: (m: unknown, p: unknown) => { suggestions: { label: string; kind?: unknown; insertText: string; detail?: string }[] } };
    hover?: { provideHover: (m: unknown, p: unknown) => { contents: { value: string }[] } | null };
    /** How many times each registration was made. */
    calls: Record<string, number>;
  } = { calls: {} };
  const count = (what: string) => {
    got.calls[what] = (got.calls[what] ?? 0) + 1;
  };
  const languages: { id: string }[] = [];
  class Range {
    constructor(public a: number, public b: number, public c: number, public d: number) {}
  }
  const fake = {
    Range,
    languages: {
      getLanguages: () => languages,
      register: (language: { id: string }) => {
        languages.push(language);
        count('register');
      },
      setLanguageConfiguration: () => count('setLanguageConfiguration'),
      setMonarchTokensProvider: (id: string, def: object) => {
        // A copy: Monaco's compiler writes into the definition it compiles.
        got.tokenizer = compile(id, structuredClone(def)).tokenizer as unknown as Record<string, Compiled[]>;
      },
      registerCompletionItemProvider: (_id: string, provider: typeof got.completion) => {
        count('registerCompletionItemProvider');
        got.completion = provider;
      },
      registerHoverProvider: (_id: string, provider: typeof got.hover) => {
        count('registerHoverProvider');
        got.hover = provider;
      },
      registerDocumentFormattingEditProvider: () => count('registerDocumentFormattingEditProvider'),
      CompletionItemKind: { Function: 1, Operator: 2, Keyword: 3, Snippet: 4 },
      CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
    },
  };
  return { got, monaco: fake as unknown as typeof import('monaco-editor') };
}

/** What `registerAskl` hands to Monaco, with the engine's document (the snapshot) arrived. */
function capture() {
  const { got, monaco } = fakeMonaco();
  registerAskl(monaco);
  applyLanguage(monaco, structuredClone(DOCUMENT));
  return got;
}

/**
 * The token the first rule of `state` that matches at the start of `text`
 * gives, as Monaco's lexer picks it: a `cases` action is decided on the text
 * the rule matched.
 */
function tokenOf(tokenizer: Record<string, Compiled[]>, state: string, text: string): unknown {
  for (const rule of tokenizer[state]) {
    const m = rule.resolveRegex(state).exec(text);
    if (m && m[0].length > 0) {
      let action = rule.action as { test?: (id: string, m: string[], s: string, eos: boolean) => unknown } | string;
      if (typeof action === 'object' && action !== null && typeof action.test === 'function') {
        action = action.test(m[0], m, state, m[0].length === text.length) as typeof action;
      }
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
    const text = said?.contents.map((c) => c.value).join(' ');
    expect(text).toContain('requires nothing of either end');
    expect(text).not.toContain('condition');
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

describe('askl language: sources take where and union', () => {
  const suggestionsFor = (word: string) =>
    capture().completion!.provideCompletionItems(model(word), position).suggestions;
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';

  it('highlights `where` and `union` as operators, `all` and `quiet` as words', () => {
    const { tokenizer } = capture();
    expect(tokenOf(tokenizer!, 'root', 'where func')).toBe('keyword.operator');
    expect(tokenOf(tokenizer!, 'root', 'union #y')).toBe('keyword.operator');
    expect(tokenOf(tokenizer!, 'root', 'all where func')).toBe('keyword');
    expect(tokenOf(tokenizer!, 'root', 'quiet @k func')).toBe('keyword');
    // Guarded like the other words: a longer identifier stays an identifier.
    for (const ident of ['allocate', 'unions', 'whereas', 'quietly']) {
      expect(String(tokenOf(tokenizer!, 'root', ident))).not.toMatch(/^keyword/);
    }
  });

  it('completes `where`, `union`, `all where …` and `quiet`', () => {
    const byLabel = new Map(suggestionsFor('').map((s) => [s.label, s]));
    expect(byLabel.get('where')?.insertText).toBe('where ');
    expect(byLabel.get('where')?.detail).toContain('#x where func');
    expect(byLabel.get('union')?.insertText).toBe('union ');
    expect(byLabel.get('union')?.detail).toContain('#x union #y');
    expect(byLabel.get('all')?.insertText).toBe('all where ${1:func}');
    expect(byLabel.get('all')?.detail).toContain('top level');
    expect(byLabel.get('quiet')?.detail).toContain('not drawn');
  });

  it('offers no top-level `select`, and calls search, loc and use sources', () => {
    const suggestions = suggestionsFor('');
    expect(suggestions.some((s) => /\bselect\b/.test(s.insertText))).toBe(false);
    for (const label of ['search', 'loc', 'use']) {
      expect(suggestions.find((s) => s.label === label)?.detail).toMatch(/^source/);
    }
  });

  it('explains `where`, `union`, `all` and `quiet` on hover', () => {
    expect(hoverText('where')).toContain('#x where func');
    expect(hoverText('where')).toContain('(#x union #y) where func');
    expect(hoverText('union')).toContain('search("a") union search("b")');
    expect(hoverText('all')).toContain('all where func');
    expect(hoverText('all')).toContain('top level');
    expect(hoverText('quiet')).toContain('nothing of it is drawn');
  });

  it('knows no `select`: not highlighted, not completed, no hover', () => {
    const { tokenizer } = capture();
    expect(String(tokenOf(tokenizer!, 'root', 'select'))).not.toMatch(/^keyword/);
    expect(suggestionsFor('').some((s) => s.label === 'select')).toBe(false);
    expect(hoverText('select')).toBe('');
  });

  it('says on hover that a label use is a source', () => {
    expect(hoverText('#x')).toContain('where');
    expect(hoverText('or')).toContain('union');
  });
});

describe('askl language: the set words `minus`, `intersect` and `instances` beside `union`', () => {
  const suggestionsFor = (word: string) =>
    capture().completion!.provideCompletionItems(model(word), position).suggestions;
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';

  it('highlights them as `union` is highlighted, and no word that holds them', () => {
    const { tokenizer } = capture();
    const union = tokenOf(tokenizer!, 'root', 'union #y');
    expect(union).toBe('keyword.operator');
    expect(tokenOf(tokenizer!, 'root', 'minus #y')).toBe(union);
    expect(tokenOf(tokenizer!, 'root', 'intersect #y')).toBe(union);
    expect(tokenOf(tokenizer!, 'root', 'instances(#y)')).toBe(union);
    for (const ident of ['minused', 'intersection', 'instancesOf']) {
      expect(String(tokenOf(tokenizer!, 'root', ident)), ident).not.toMatch(/^keyword/);
    }
  });

  it('completes them where `union` is completed', () => {
    const byLabel = new Map(suggestionsFor('').map((s) => [s.label, s]));
    const union = byLabel.get('union')!;
    for (const word of ['minus', 'intersect']) {
      expect(byLabel.get(word)?.kind, word).toBe(union.kind);
      expect(byLabel.get(word)?.insertText, word).toBe(`${word} `);
    }
    expect(byLabel.get('minus')?.detail).toContain('#x minus #y');
    expect(byLabel.get('intersect')?.detail).toContain('#x intersect #y');
    expect(byLabel.get('instances')?.kind).toBe(union.kind);
    expect(byLabel.get('instances')?.insertText).toBe('instances(${1:#name})');
    expect(byLabel.get('instances')?.detail).toContain('#x minus instances(#y)');
    for (const word of ['union', 'minus', 'intersect', 'instances']) {
      expect(byLabel.get(word)?.detail ?? '', word).not.toContain('\n');
    }
  });

  it('explains each on hover, as `union` is explained', () => {
    const minus = hoverText('minus');
    expect(minus).toContain('**minus** (joins sources)');
    expect(minus).toContain('#a minus #b');
    expect(minus).toContain('not in');
    expect(minus).toContain('all minus #w');
    expect(minus).toContain('`#x minus func` → `#x where not func`');
    const intersect = hoverText('intersect');
    expect(intersect).toContain('**intersect** (joins sources)');
    expect(intersect).toContain('#a intersect #b');
    expect(intersect).toContain('(#a minus #b) union #c');
    const instances = hoverText('instances');
    expect(instances).toContain('**instances** (on the right of `minus` or `intersect`)');
    expect(instances).toContain('compare exact instances, not symbols');
    expect(instances).toContain('#a minus instances(#b)');
  });

  it('names all three set words where a hover says what joins sources', () => {
    for (const word of ['union', 'or', 'and', '#x']) {
      const text = hoverText(word);
      for (const set of ['union', 'minus', 'intersect'].filter((set) => set !== word)) {
        expect(text, `${word}: ${set}`).toContain(`\`${set}\``);
      }
    }
  });
});

describe('askl language: a relationship word says how its statement is reached', () => {
  const words = ['has', 'refs', 'declares', 'holds', 'calls', 'writes', 'takes', 'reads'];
  const detailOf = (word: string) =>
    capture()
      .completion!.provideCompletionItems(model(word), position)
      .suggestions.find((s) => s.label === word)?.detail ?? '';
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';

  it('says in each completion that the word is about the line from the parent', () => {
    for (const word of words) {
      expect(detailOf(word), word).toContain('reached from its parent');
    }

  });

  it('explains on hover, with both directions and the top-level refusal', () => {
    for (const word of words) {
      const said = hoverText(word);
      expect(said, word).toContain('"vfs_read" { calls func }');
      expect(said, word).toContain('{ calls "kfree" }');
      expect(said, word).toContain('top-level');
    }
  });

  it('says that `and` and `not` between the words test the pair, and never that only `or` joins them', () => {
    for (const word of words) {
      const said = hoverText(word);
      expect(said, word).toContain('`calls or holds`');
      expect(said, word).toContain('test the pair');
      expect(said, word).toContain('"vfs_read" { calls and writes }');
      expect(said, word).toContain('func { refs and not calls "kfree" }');
      expect(said, word).toContain('has and not refs func');
      expect(said, word).toContain('A bare `not calls`');
      expect(said, word).not.toContain('Words join with `or`:');
    }
    for (const word of ['and', 'or']) {
      expect(hoverText(word), word).toContain('both of one pair');
      expect(hoverText(word), word).toContain('`calls and not refs`');
    }
    expect(hoverText('not')).toContain('refs and not calls "x"');
    expect(hoverText('nested')).toContain('chooses which of its rows are shown');
    expect(detailOf('and')).toContain('`calls and writes`');
    expect(detailOf('not')).toContain('`refs and not calls`');
    for (const word of ['and', 'not']) {
      expect(detailOf(word), word).not.toContain('\n');
    }
  });

  it('prints no query in the November form', () => {
    const everything = [
      ...capture().completion!.provideCompletionItems(model(''), position).suggestions.map((s) => s.detail ?? ''),
      ...['where', 'or', 'and', 'union', 'all', 'quiet', 'some', 'no', 'forced', ...words].map(hoverText),
    ].join('\n');
    expect(everything).not.toMatch(/\b(has|refs|declares|holds|calls|writes|takes|reads) \{/);
  });
});

describe('askl language: a context line holds for its block', () => {
  const suggestionsFor = (word: string) =>
    capture().completion!.provideCompletionItems(model(word), position).suggestions;
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';

  it('highlights `context` and `hide` as words, and `preamble` as none', () => {
    const { tokenizer } = capture();
    expect(tokenOf(tokenizer!, 'root', 'context project("kueue")')).toBe('keyword');
    expect(tokenOf(tokenizer!, 'root', 'hide(package("fmt"))')).toBe('keyword');
    for (const ident of ['preamble', 'contextual', 'hidden']) {
      expect(String(tokenOf(tokenizer!, 'root', ident))).not.toMatch(/^keyword/);
    }
  });

  it('completes `context` and `hide( … )`, and offers no `preamble`', () => {
    const byLabel = new Map(suggestionsFor('').map((s) => [s.label, s]));
    expect(byLabel.get('context')?.detail).toContain('every statement of its block');
    expect(byLabel.get('hide')?.insertText).toContain('hide(');
    expect(byLabel.get('hide')?.detail).toContain('context');
    expect(suggestionsFor('').some((s) => /preamble/.test(`${s.label} ${s.insertText} ${s.detail}`))).toBe(false);
  });

  it('explains `context` and `hide` on hover', () => {
    expect(hoverText('context')).toContain('every statement of its block');
    expect(hoverText('context')).toContain('"main" { context calls; { } }');
    expect(hoverText('hide')).toContain('for that statement only');
    expect(hoverText('context')).toContain('context project("kueue") hide(package("fmt"))');
    expect(hoverText('hide')).toContain('context hide(');
    expect(hoverText('preamble')).toBe('');
  });
});

describe('askl language: nothing carries by itself', () => {
  const suggestions = () => capture().completion!.provideCompletionItems(model(''), position).suggestions;
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';

  it('highlights no `inherit` and no `ignore` as words', () => {
    const { tokenizer } = capture();
    for (const ident of ['inherit', 'ignore']) {
      expect(String(tokenOf(tokenizer!, 'root', ident)), ident).not.toMatch(/^keyword/);
    }
  });

  it('offers no `inherit`, no `ignore` and no `@@` label', () => {
    const offered = suggestions().map((s) => `${s.label} ${s.insertText} ${s.detail ?? ''}`).join('\n');
    expect(offered).not.toMatch(/inherit/);
    expect(offered).not.toMatch(/\bignore\b/);
    expect(offered).not.toMatch(/@@/);
    expect(hoverText('@@x')).not.toMatch(/inherit/);
  });
});

describe('askl language: what is hidden can be shown again', () => {
  const suggestions = () => capture().completion!.provideCompletionItems(model(''), position).suggestions;
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';

  it('highlights `unhide` as a word, and the kind in `any( … )`', () => {
    const { tokenizer } = capture();
    expect(tokenOf(tokenizer!, 'root', 'unhide(package("fmt"))')).toBe('keyword');
    expect(tokenOf(tokenizer!, 'root', 'unhide')).toBe('keyword');
    expect(String(tokenOf(tokenizer!, 'root', 'unhidden'))).not.toMatch(/^keyword/);
    for (const kind of ['type', 'project', 'package', 'relationship']) {
      expect(tokenOf(tokenizer!, 'inCall', `${kind})`), kind).toBe('keyword');
    }
    // `package("x")` inside `hide( … )` is a verb with its arguments, not a kind.
    expect(tokenOf(tokenizer!, 'inCall', 'package("x")')).not.toBe('keyword');
  });

  it('completes `unhide`, `unhide( … )` and `any(kind)`', () => {
    const byLabel = new Map(suggestions().map((s) => [s.label, s]));
    expect(byLabel.get('unhide')?.insertText).toBe('unhide');
    expect(byLabel.get('unhide')?.detail).toContain('hidden before it');
    expect(byLabel.get('unhide( … )')?.insertText).toContain('unhide(');
    expect(byLabel.get('any(kind)')?.insertText).toContain('any(');
    expect(byLabel.get('any(kind)')?.insertText).toContain('type');
    expect(byLabel.get('any(kind)')?.detail).toContain('cancel');
  });

  it('explains `unhide` and `any(kind)` on hover', () => {
    expect(hoverText('unhide')).toContain('"Sprintf" unhide');
    expect(hoverText('unhide')).toContain('context unhide');
    expect(hoverText('unhide')).toContain('notice');
    expect(hoverText('unhide')).toContain('never selects');
    expect(hoverText('hide')).toContain('not found, even by its name');
    expect(hoverText('any')).toContain('context any(type)');
  });
});

describe('askl language: `filter` and a bare `any` are gone', () => {
  const suggestions = () => capture().completion!.provideCompletionItems(model(''), position).suggestions;
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';
  const hoverWords = ['or', 'and', 'where', 'union', 'all', 'context', 'hide', 'any', 'unhide', 'quiet', 'select', 'forced'];

  it('does not highlight `filter` as a word', () => {
    const { tokenizer } = capture();
    expect(String(tokenOf(tokenizer!, 'root', 'filter("type", "func")'))).not.toMatch(/^keyword/);
    expect(tokenOf(tokenizer!, 'root', 'any("x")')).toBe('keyword');
  });

  it('completes neither `filter` nor a bare `any`', () => {
    for (const s of suggestions()) {
      expect(s.label, s.label).not.toBe('filter');
      expect(s.insertText, s.label).not.toContain('filter(');
      expect(s.insertText, s.label).not.toBe('any');
    }
    const byLabel = new Map(suggestions().map((s) => [s.label, s]));
    expect(byLabel.get('any("name")')?.insertText).toContain('any("');
  });

  it('explains no removed word, and offers none', () => {
    expect(hoverText('filter')).toBe('');
    for (const word of hoverWords) {
      expect(hoverText(word), word).not.toContain('filter(');
      expect(hoverText(word), word).not.toMatch(/bare `any`/);
    }
    for (const s of suggestions()) {
      expect(s.detail ?? '', s.label).not.toContain('filter(');
      expect(s.detail ?? '', s.label).not.toMatch(/bare `any`/);
    }
  });
});

describe('askl language: a child that names a start filters, `some` makes one filter', () => {
  const suggestionsFor = (word: string) =>
    capture().completion!.provideCompletionItems(model(word), position).suggestions;
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';

  it('highlights `some` as a word', () => {
    const { tokenizer } = capture();
    expect(tokenOf(tokenizer!, 'root', 'some func')).toBe('keyword');
    for (const ident of ['something', 'someone']) {
      expect(String(tokenOf(tokenizer!, 'root', ident))).not.toMatch(/^keyword/);
    }
  });

  it('completes `some` as making a statement in braces required', () => {
    const some = suggestionsFor('').find((s) => s.label === 'some');
    expect(some?.insertText).toBe('some ');
    expect(some?.detail).toContain('makes the statement required');
    expect(some?.detail).not.toContain('condition');
  });

  it('explains on hover what `some` keeps and that names already filter', () => {
    const text = hoverText('some');
    expect(text).toContain('"main" { some writes data }');
    expect(text).toContain('is required');
    expect(text).toContain('is optional');
    expect(text).not.toContain('condition');
    expect(text).toContain('lists');
    expect(text).toContain('top-level');
  });

  it('highlights `no` as `some` is, and not inside a name', () => {
    const { tokenizer } = capture();
    expect(tokenOf(tokenizer!, 'root', 'no "kfree"')).toBe(tokenOf(tokenizer!, 'root', 'some "kfree"'));
    expect(tokenOf(tokenizer!, 'root', 'no calls func')).toBe('keyword');
    for (const ident of ['node', 'notify', 'nonce']) {
      expect(String(tokenOf(tokenizer!, 'root', ident))).not.toMatch(/^keyword/);
    }
  });

  it('completes `no` where `some` is completed, as the same kind of word', () => {
    const all = suggestionsFor('');
    const some = all.find((s) => s.label === 'some');
    const no = all.find((s) => s.label === 'no');
    expect(no?.insertText).toBe('no ');
    expect(no?.kind).toBe(some?.kind);
    expect(no?.detail).toContain('keeps the parent only when it has no such child');
    expect(no?.detail).not.toContain('\n');
    expect(all.indexOf(no!)).toBe(all.indexOf(some!) + 1);
  });

  it('explains on hover what `no` keeps, what its braces narrow and that it means no direct line', () => {
    const text = hoverText('no');
    expect(text).toContain('**no** (in front of a statement in braces)');
    expect(text).toContain('func(g"vfs_*") { no "kfree" }');
    expect(text).toContain('keeps the parent only when it has no such child');
    expect(text).toContain('nothing of the `no` statement is shown');
    expect(text).toContain('`no "b" { "c" }`');
    expect(text).toContain('no b that relates to c');
    expect(text).toContain('`no calls "x"` means no direct line');
    expect(text).toContain('top-level');
  });

  it('explains `no` and `some` after a traversal word as before it', () => {
    // A mode word may stand first (`unnest no calls func`): the hover is
    // decided by the word under the cursor, not by the statement's first word.
    const lineModel = (line: string) => {
      const wordAt = ({ column }: { column: number }) => {
        const ident = /[A-Za-z_]\w*/g;
        for (let m = ident.exec(line); m; m = ident.exec(line)) {
          const start = m.index + 1;
          if (column >= start && column <= start + m[0].length) {
            return { word: m[0], startColumn: start, endColumn: start + m[0].length };
          }
        }
        return null;
      };
      return {
        getLineContent: () => line,
        getWordAtPosition: wordAt,
        getWordUntilPosition: wordAt,
      };
    };
    const hoverAt = (line: string, word: string) =>
      capture()
        .hover!.provideHover(lineModel(line), { lineNumber: 1, column: line.indexOf(` ${word} `) + 2 })
        ?.contents.map((c) => c.value)
        .join(' ') ?? '';
    for (const word of ['no', 'some']) {
      expect(hoverAt(`"p" { unnest ${word} calls func }`, word), word).toBe(hoverText(word));
      expect(hoverAt(`"p" { nested ${word} calls func }`, word), word).toBe(hoverText(word));
    }
    const words = suggestionsFor('').map((s) => s.label);
    expect(words).toContain('no');
    expect(words).toContain('unnest');
  });
});

describe('askl language: the order of hiding words, forced and unnest (L4b)', () => {
  const suggestions = () =>
    capture().completion!.provideCompletionItems(model(''), position).suggestions;
  const detailOf = (label: string) => suggestions().find((s) => s.label === label)?.detail ?? '';
  const hoverText = (word: string) =>
    capture()
      .hover!.provideHover(model(word), position)
      ?.contents.map((c) => c.value)
      .join(' ') ?? '';

  it('explains that hiding words apply in order and the last one decides', () => {
    const text = hoverText('unhide');
    expect(text).toContain('in order');
    expect(text).toContain('last');
    expect(text).toContain('context hide(package("os")) unhide(package("os"))');
    expect(text).not.toContain('Depth is the only order');
    expect(text).not.toContain('is an error');
    for (const label of ['unhide', 'unhide( … )']) {
      expect(detailOf(label), label).not.toContain('farther out');
      expect(detailOf(label), label).toContain('before it');
    }
  });

  it('says a relationship word beside `forced` is refused', () => {
    const text = hoverText('forced');
    expect(text).toContain('forced(calls) "x"');
    expect(text).toContain('refused');
    expect(text).toContain('context');
    expect(detailOf('forced')).toContain('no relationship word beside it');
    expect(detailOf('forced')).toContain('the line requires nothing');
  });

  it('says `unnest` acts on any statement that names nothing', () => {
    const detail = detailOf('unnest');
    expect(detail).not.toContain('listing');
    expect(detail).toContain('optional or between two names');
    expect(detail).toContain('names nothing');
    expect(detail).toContain('folded');
  });
});

describe('askl language: the editor colours every word of the engine, and no other', () => {
  // The words where they stand, grouped by the kinds the engine serves:
  //  - statement: the type words, `project`, `package`, the sources, the
  //    hiding words, the statement words, the literals of a layer;
  //  - relationship; logical; source: the set words `union` and `where`;
  //  - kind: what `any( … )` cancels (the document's `anyKinds`);
  //  - literal: the values `true` and `false` (`boolean` in `askl.pest`), no
  //    word of the language.
  const ofKind = (...kinds: string[]) => DOCUMENT.words.filter((w) => kinds.includes(w.kind)).map((w) => w.text);
  const ENGINE = {
    statement: ofKind('type', 'project', 'package', 'source', 'hiding', 'statement', 'layerLiteral'),
    relationship: ofKind('relationship'),
    logical: ofKind('logical'),
    source: ofKind('set'),
    kind: (DOCUMENT.monarch as { anyKinds?: string[] }).anyKinds ?? [],
    literal: ['true', 'false'],
  };

  it('groups every served word, each in one group', () => {
    for (const [group, words] of Object.entries(ENGINE)) {
      expect(words.length, group).toBeGreaterThan(0);
    }
    const grouped = [...ENGINE.statement, ...ENGINE.relationship, ...ENGINE.logical, ...ENGINE.source];
    expect([...grouped].sort()).toEqual(DOCUMENT.words.map((w) => w.text).sort());
  });

  it('holds no word list and no grammar of its own: both are the engine\'s', () => {
    // Every source file of the app but the tests.
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) files.push(path);
      }
    };
    walk(join(__dirname, '..'));
    expect(files.length).toBeGreaterThan(10);
    const words = new Set(DOCUMENT.words.map((w) => w.text));
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (file.endsWith('monaco-askl-language.tsx')) {
        // The one tokenizer askl gets is the served one.
        expect(text).not.toMatch(/tokenizer\s*:/);
        expect(Array.from(text.matchAll(/setMonarchTokensProvider\(([^)]*)\)/g)).map((m) => m[1])).toEqual([
          'LANGUAGE_ID, document.monarch',
        ]);
      }
      expect(text, file).not.toMatch(/tests\/mock\/language/);
      // No list of three or more of the engine's words: an array literal of
      // quoted words alone.
      for (const list of Array.from(text.matchAll(/\[([^\[\]]*)\]/g))) {
        if (!/^(?:\s*['"][A-Za-z_][A-Za-z0-9_]*['"]\s*,?)*\s*$/.test(list[1])) continue;
        const items = Array.from(list[1].matchAll(/['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g)).map((m) => m[1]);
        const known = items.filter((item) => words.has(item));
        expect(known.length >= 3 ? `${file}: [${known.join(', ')}]` : '', file).toBe('');
      }
    }
  });

  it('colours each word where it stands', () => {
    const { tokenizer } = capture();
    for (const word of [...ENGINE.statement, ...ENGINE.relationship]) {
      expect(tokenOf(tokenizer!, 'root', `${word} `), word).toBe('keyword');
      // Guarded by \b like the grammar's !XID_CONTINUE.
      expect(String(tokenOf(tokenizer!, 'root', `${word}x`)), `${word}x`).not.toMatch(/^keyword/);
    }
    for (const word of [...ENGINE.logical, ...ENGINE.source]) {
      expect(tokenOf(tokenizer!, 'root', `${word} `), word).toBe('keyword.operator');
    }
    for (const word of ENGINE.logical) {
      expect(tokenOf(tokenizer!, 'inCall', `${word} `), word).toBe('keyword.operator');
    }
    for (const word of [...ENGINE.relationship, ...ENGINE.kind, ...ENGINE.literal]) {
      expect(tokenOf(tokenizer!, 'inCall', `${word})`), word).toBe('keyword');
    }
  });

  it('colours `symbol`, `nested` and `limits` as in the engine\'s examples', () => {
    const { tokenizer } = capture();
    expect(tokenOf(tokenizer!, 'root', 'symbol { }')).toBe('keyword');
    expect(tokenOf(tokenizer!, 'root', 'nested }')).toBe('keyword');
    expect(tokenOf(tokenizer!, 'root', 'limits(symbols=5)')).toBe('keyword');
  });

  it('colours none of the words the language dropped', () => {
    const { tokenizer } = capture();
    for (const word of ['filter', 'select', 'inherit', 'ignore', 'preamble', 'derive', 'scope']) {
      expect(String(tokenOf(tokenizer!, 'root', `${word} `)), word).not.toMatch(/^keyword/);
    }
  });
});

describe('askl language: the editor helps with `symbol`, `nested` and `limits`', () => {
  const { completion, hover } = capture();
  const suggestions = () => completion!.provideCompletionItems(model(''), position).suggestions;
  const hoverText = (word: string) =>
    (hover!.provideHover(model(word), position)?.contents ?? []).map((c) => c.value).join('\n');

  it('completes the three words, `limits` with its arguments', () => {
    const byLabel = new Map(suggestions().map((s) => [s.label, s]));
    expect(byLabel.get('symbol')?.insertText).toBe('symbol');
    expect(byLabel.get('symbol')?.detail).toMatch(/stands for symbols/);
    expect(byLabel.get('nested')?.insertText).toBe('nested');
    expect(byLabel.get('nested')?.detail).toMatch(/exactly one structural level/);
    expect(byLabel.get('limits')?.insertText).toBe('limits(symbols=${1:300})');
    expect(byLabel.get('limits')?.detail).toMatch(/symbols=N/);
    expect(byLabel.get('limits')?.detail).toMatch(/listing=M/);
  });

  it('explains `symbol` on hover: instances by default, the word widens', () => {
    const text = hoverText('symbol');
    expect(text).toMatch(/\*\*symbol\*\*/);
    expect(text).toMatch(/stands for instances/);
    expect(text).toMatch(/`#a symbol`/);
  });

  it('explains `nested` and `unnest` on hover as the two traversal words', () => {
    for (const word of ['nested', 'unnest']) {
      const text = hoverText(word);
      expect(text, word).toMatch(new RegExp(`\\*\\*${word}\\*\\*`));
      expect(text, word).toMatch(/exactly one structural level/);
      expect(text, word).toMatch(/folded/);
    }
  });

  it('explains `limits` on hover: both fields, zero, and a context line', () => {
    const text = hoverText('limits');
    expect(text).toMatch(/\*\*limits\*\*/);
    expect(text).toMatch(/symbols=N/);
    expect(text).toMatch(/listing=M/);
    expect(text).toMatch(/`0` means unlimited/);
    expect(text).toMatch(/context limits\(symbols=300\)/);
  });
});

describe('askl language: the editor completes and explains every word it colours', () => {
  const { completion, hover } = capture();
  const suggestions = () => completion!.provideCompletionItems(model(''), position).suggestions;
  const hoverText = (word: string) =>
    (hover!.provideHover(model(word), position)?.contents ?? []).map((c) => c.value).join('\n');
  /** The suggestions that write `word` itself: the label and the text both start with it. */
  const offering = (word: string) =>
    suggestions().filter(
      (s) => s.label.startsWith(word) && new RegExp(`^${word}(?![A-Za-z0-9_])`).test(s.insertText),
    );
  const served = () => DOCUMENT.words.map((w) => w.text);

  it('offers and explains every word the engine serves', () => {
    expect(served().length).toBeGreaterThan(0);
    for (const word of served()) {
      expect(offering(word).length, `${word} is completed`).toBeGreaterThan(0);
      expect(hoverText(word), `${word} is explained`).toContain(`**${word}**`);
    }
  });

  it('completes the type words bare, and says what each selects', () => {
    const byLabel = new Map(suggestions().map((s) => [s.label, s]));
    expect(byLabel.get('func')?.insertText).toBe('func');
    expect(byLabel.get('func')?.detail).toMatch(/^type word: function symbols/);
    expect(byLabel.get('func')?.detail).toContain('func("name")');
    expect(byLabel.get('data')?.insertText).toBe('data');
    expect(byLabel.get('data')?.detail).toMatch(/^type word: data symbols/);
  });

  it('completes `field` and `method` as it completes every type word', () => {
    const byLabel = new Map(suggestions().map((s) => [s.label, s]));
    for (const word of ['field', 'method']) {
      expect(offering(word).map((s) => s.insertText), word).toEqual([word]);
      expect(byLabel.get(word)?.detail, word).toMatch(/^type word: field symbols/);
      expect(byLabel.get(word)?.detail, word).toContain(`${word}("name")`);
      const said = hoverText(word);
      expect(said, word).toContain(`**${word}** (type word)`);
      expect(said, word).toContain('and no other');
      expect(said, word).toContain(`${word}("handler")`);
      expect(said, word).toContain(`all where ${word}`);
    }
    expect(hoverText('field')).toContain('type("file_operations") { has field }');
    expect(hoverText('field')).toContain('`method` is the same word');
    expect(hoverText('method')).toContain('`field` is the same word');
  });

  it('explains the type words: bare a test of their statement, with a name a start', () => {
    const func = hoverText('func');
    expect(func).toMatch(/\*\*func\*\* \(type word\)/);
    expect(func).toContain('Function symbols');
    expect(func).toContain('file("/main.go") { func }');
    expect(func).toContain('func("handler")');
    expect(func).toContain('and no other');
    const data = hoverText('data');
    expect(data).toContain('package-level variables and constants');
    expect(data).toContain('mod("config") { data }');
    expect(hoverText('type')).toContain('any(type)');
  });

  it('completes and explains `layer` with its literals', () => {
    const byLabel = new Map(suggestions().map((s) => [s.label, s]));
    expect(byLabel.get('layer')?.insertText).toMatch(/^layer \{ \$\{1:ephemeral_symbol\(/);
    expect(byLabel.get('layer')?.detail).toMatch(/^source/);
    const text = hoverText('layer');
    expect(text).toMatch(/\*\*layer\*\* \(source\)/);
    expect(text).toContain('ephemeral_instance');
    expect(hoverText('ephemeral_symbol')).toContain('Inside `layer { … }` only');
  });

  it('completes and explains `project` and `search`, without the word "verb"', () => {
    const byLabel = new Map(suggestions().map((s) => [s.label, s]));
    expect(byLabel.get('project')?.insertText).toBe('project("${1:name}")');
    expect(byLabel.get('project')?.detail).toContain('one project');
    expect(byLabel.get('search')?.insertText).toBe('search("${1:query}")');
    expect(hoverText('project')).toContain('project("myproject") "main" {}');
    expect(hoverText('project')).toContain('context');
    expect(hoverText('search')).toMatch(/\*\*search\*\* \(source\)/);
    expect(hoverText('search')).toContain('no regex');
    expect(hoverText('search')).toContain('search("kmalloc") union search("kzalloc")');
    for (const s of suggestions()) expect(s.detail ?? '', s.label).not.toMatch(/\bverb\b/);
  });

  it('completes and explains `not`: a test, beside a name joined with `and`', () => {
    expect(offering('not')[0]?.insertText).toBe('not ');
    const text = hoverText('not');
    expect(text).toMatch(/\*\*not\*\* \(operator\)/);
    expect(text).toContain('"main" and not "x"');
    expect(text).toContain('never a source');
  });
});

describe('askl language: the editor loads the language from the engine', () => {
  const answer = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  const unreachable = () => Promise.reject(new TypeError('Failed to fetch'));

  it('before the document arrives: no colours, and completion and hover still work', () => {
    const { got, monaco } = fakeMonaco();
    registerAskl(monaco);
    expect(got.tokenizer).toBeUndefined();
    expect(servedWords(monaco)).toEqual([]);
    const labels = got.completion!.provideCompletionItems(model(''), position).suggestions.map((s) => s.label);
    expect(labels).toContain('forced');
    expect(got.hover!.provideHover(model('forced'), position)?.contents.map((c) => c.value).join(' ')).toContain('forced');
  });

  it('colours once the engine answers, and asks no more after that', async () => {
    const { got, monaco } = fakeMonaco();
    registerAskl(monaco);
    let asked = 0;
    const engine = () => {
      asked += 1;
      return answer(DOCUMENT);
    };
    expect(await loadAsklLanguage(monaco, engine)).toBe(true);
    expect(tokenOf(got.tokenizer!, 'root', 'calls ')).toBe('keyword');
    expect(servedWords(monaco).map((w) => w.text)).toEqual(DOCUMENT.words.map((w) => w.text));
    expect(got.hover!.provideHover(model('calls'), position)?.contents[0].value).toBe('**calls** (relationship word)');
    expect(await loadAsklLanguage(monaco, engine)).toBe(true);
    expect(asked).toBe(1);
  });

  it('asks again on the next call when the engine could not be reached, or did not answer the document', async () => {
    const { got, monaco } = fakeMonaco();
    registerAskl(monaco);
    expect(await loadAsklLanguage(monaco, unreachable)).toBe(false);
    expect(await loadAsklLanguage(monaco, () => answer('no', 503))).toBe(false);
    expect(await loadAsklLanguage(monaco, () => answer({ words: 'func' }))).toBe(false);
    expect(got.tokenizer).toBeUndefined();
    expect(await loadAsklLanguage(monaco, () => answer(DOCUMENT))).toBe(true);
    expect(tokenOf(got.tokenizer!, 'root', 'where ')).toBe('keyword.operator');
  });

  it('sends one request while one is out', async () => {
    const { monaco } = fakeMonaco();
    registerAskl(monaco);
    let asked = 0;
    let release: () => void = () => {};
    const engine = () => {
      asked += 1;
      return new Promise<Response>((resolve) => {
        release = () => resolve(new Response(JSON.stringify(DOCUMENT)));
      });
    };
    const first = loadAsklLanguage(monaco, engine);
    const second = loadAsklLanguage(monaco, engine);
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(asked).toBe(1);
  });
});

describe('askl language: a Monaco gets the language once, however often an editor mounts', () => {
  it('a second editor mount registers nothing again, and the engine\'s grammar still arrives', async () => {
    const { got, monaco } = fakeMonaco();
    registerAskl(monaco);
    const once = { ...got.calls };
    expect(once).toEqual({
      register: 1,
      setLanguageConfiguration: 1,
      registerCompletionItemProvider: 1,
      registerHoverProvider: 1,
      registerDocumentFormattingEditProvider: 1,
    });
    // The editor is mounted again (a layout change): its `beforeMount` runs again.
    registerAskl(monaco);
    expect(await loadAsklLanguage(monaco, () => Promise.resolve(new Response(JSON.stringify(DOCUMENT))))).toBe(true);
    registerAskl(monaco);
    expect(got.calls).toEqual(once);
    expect(tokenOf(got.tokenizer!, 'root', 'calls ')).toBe('keyword');
  });

  it('another Monaco gets its own registration', () => {
    const first = fakeMonaco();
    const second = fakeMonaco();
    registerAskl(first.monaco);
    registerAskl(second.monaco);
    expect(first.got.calls.registerCompletionItemProvider).toBe(1);
    expect(second.got.calls.registerCompletionItemProvider).toBe(1);
  });
});
