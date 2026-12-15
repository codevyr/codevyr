import { describe, it, expect } from 'vitest';
import { ASKL_WORDS, NOT_WORDS, registerAskl } from './monaco-askl-language';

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

  it('prints no query in the November form', () => {
    const everything = [
      ...capture().completion!.provideCompletionItems(model(''), position).suggestions.map((s) => s.detail ?? ''),
      ...['where', 'or', 'and', 'union', 'all', 'quiet', 'some', 'forced', ...words].map(hoverText),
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
  // The words of the language as the engine (askld) has them, written out
  // here so that a word the engine gains or drops is one line in this test
  // and one in `ASKL_WORDS`:
  //  - statement: the grammar's own words (`askl.pest`: forced_kw, hide_kw,
  //    unhide_kw, any_kw) and the builder's (`verb/generic/mod.rs`, each
  //    word's `NAME`);
  //  - relationship: `Word::ALL` in `relationship.rs`;
  //  - logical, source: or_kw, and_kw, not_kw; union_kw, where_kw;
  //  - kind: what `any( … )` cancels (`build_any_kind`, `verb/hiding.rs`);
  //  - literal: `boolean` in `askl.pest`.
  const ENGINE = {
    statement: [
      'all', 'any', 'context', 'data', 'dir', 'ephemeral_instance', 'ephemeral_ref',
      'ephemeral_symbol', 'field', 'file', 'forced', 'func', 'hide', 'label', 'layer',
      'limits', 'loc', 'macro', 'method', 'mod', 'nested', 'package', 'project', 'quiet',
      'search', 'some', 'symbol', 'type', 'unhide', 'unnest', 'use',
    ],
    relationship: ['calls', 'declares', 'has', 'holds', 'reads', 'refs', 'takes', 'writes'],
    logical: ['and', 'not', 'or'],
    source: ['union', 'where'],
    kind: ['package', 'project', 'relationship', 'type'],
    literal: ['false', 'true'],
  };
  const sorted = (words: readonly string[] | undefined) => [...(words ?? [])].sort();

  it('lists the engine\'s words, each list in one place', () => {
    expect(ASKL_WORDS).toBeDefined();
    for (const [group, words] of Object.entries(ENGINE)) {
      expect(sorted(ASKL_WORDS?.[group as keyof typeof ENGINE]), group).toEqual(words);
    }
    expect(Object.keys(ASKL_WORDS ?? {}).sort()).toEqual(Object.keys(ENGINE).sort());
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
  const coloured = () => Object.values(ASKL_WORDS).flat() as string[];

  it('offers and explains every coloured word but the named values', () => {
    for (const word of coloured()) {
      if ((NOT_WORDS as readonly string[]).includes(word)) continue;
      expect(offering(word).length, `${word} is completed`).toBeGreaterThan(0);
      expect(hoverText(word), `${word} is explained`).toContain(`**${word}**`);
    }
  });

  it('names its exceptions: arguments and values, never a word a statement writes', () => {
    expect([...NOT_WORDS].sort()).toEqual(['false', 'relationship', 'true']);
    for (const word of NOT_WORDS) {
      expect(coloured(), word).toContain(word);
      for (const group of ['statement', 'relationship', 'logical', 'source'] as const) {
        expect(ASKL_WORDS[group] as readonly string[], `${word} in ${group}`).not.toContain(word);
      }
    }
  });

  it('knows the words of the language: the engine\'s list', () => {
    const words = Array.from(new Set(coloured().filter((w) => !(NOT_WORDS as readonly string[]).includes(w)))).sort();
    expect(words).toEqual([
      'all', 'and', 'any', 'calls', 'context', 'data', 'declares', 'dir', 'ephemeral_instance',
      'ephemeral_ref', 'ephemeral_symbol', 'field', 'file', 'forced', 'func', 'has', 'hide', 'holds',
      'label', 'layer', 'limits', 'loc', 'macro', 'method', 'mod', 'nested', 'not', 'or', 'package',
      'project', 'quiet', 'reads', 'refs', 'search', 'some', 'symbol', 'takes', 'type', 'unhide',
      'union', 'unnest', 'use', 'where', 'writes',
    ]);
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
