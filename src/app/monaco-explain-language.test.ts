import { describe, it, expect } from 'vitest';
import { registerExplain, setExplanationLegend } from './monaco-explain-language';
import { splitLegend } from './lib/explanation';

type Rule = [RegExp, string];
type Hover = { range: { a: number; b: number; c: number; d: number }; contents: { value: string }[] } | null;

/** What `registerExplain` hands to Monaco, captured by a stand-in. */
function capture() {
  const got: {
    registered: number;
    tokenizer?: Record<string, Rule[]>;
    hover?: { provideHover: (m: unknown, p: unknown) => Hover };
  } = { registered: 0 };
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
        got.registered += 1;
      },
      setMonarchTokensProvider: (_id: string, def: { tokenizer: Record<string, Rule[]> }) => {
        got.tokenizer = def.tokenizer;
      },
      registerHoverProvider: (_id: string, provider: typeof got.hover) => {
        got.hover = provider;
      },
    },
  };
  const register = () => registerExplain(fake as unknown as typeof import('monaco-editor'));
  return { got, register };
}

/** The token the first rule that matches at the start of `text` gives. */
function tokenOf(tokenizer: Record<string, Rule[]>, text: string): string | undefined {
  for (const [re, token] of tokenizer.root) {
    const m = new RegExp(`^(?:${re.source.replace(/^\^/, '')})`).exec(text);
    if (m && m[0].length > 0) return token;
  }
  return undefined;
}

const EXPLANATION = [
  '== IR ==',
  '%1 = statement `"lock"` line=1 : Set<Instance>',
  '     role     required why=start',
  'core %1',
  '',
  'legend:',
  '     op    statement            a statement of the query, numbered in pre-order: its own words, the line they start on, its row type',
  '     role  required             it must have rows for its parent to keep a row: it names a start, is written with some, or lies between two that do',
  '     key   why=                 why it is so: one of the words written after why=',
  '     key   why=start            it names where to start: a name, a glob, or a source that is not all',
  '',
].join('\n');

describe('explanation language', () => {
  it('registers once', () => {
    const { got, register } = capture();
    register();
    register();
    expect(got.registered).toBe(1);
  });

  it('tells headings, values, keys and the query words apart', () => {
    const { got, register } = capture();
    register();
    const tokenizer = got.tokenizer!;
    expect(tokenOf(tokenizer, '== IR ==')).toBe('keyword');
    expect(tokenOf(tokenizer, 'start of %1:')).toBe('keyword');
    expect(tokenOf(tokenizer, '%12 = read')).toBe('variable');
    expect(tokenOf(tokenizer, 'why=start')).toBe('attribute.name');
    expect(tokenOf(tokenizer, '`"lock"` line=1')).toBe('string');
  });

  it('shows the key and the sentence of why=start on hover, over the word', () => {
    const { got, register } = capture();
    register();
    const { text, legend } = splitLegend(EXPLANATION);
    const lines = text.split('\n');
    const model = { getLinesContent: () => lines };
    setExplanationLegend(model as never, legend);

    const column = lines[2].indexOf('start') + 1;
    const said = got.hover!.provideHover(model, { lineNumber: 3, column: column + 2 });
    expect(said?.contents.map((c) => c.value)).toEqual([
      '`why=` why it is so: one of the words written after why=',
      '`why=start` it names where to start: a name, a glob, or a source that is not all',
    ]);
    expect(said?.range).toEqual({ a: 3, b: column, c: 3, d: column + 'start'.length });
  });

  it('shows nothing for a model without a legend', () => {
    const { got, register } = capture();
    register();
    const model = { getLinesContent: () => ['core %1'] };
    expect(got.hover!.provideHover(model, { lineNumber: 1, column: 1 })).toBeNull();
  });
});
