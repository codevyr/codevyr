import { describe, it, expect } from 'vitest';
import { answerSign, answerSignLabel } from './answer_sign';

const READ_CUT =
  'at least 1001 symbols in `func`: the read that found them stopped at its limit, so each is a true match and there may be more. Narrow it with a name or glob, a type filter, `hide(...)`, `project(...)`, or fewer hops';

const span = (line: number) => ({ Span: [[line, 34], [line, 39]] as [[number, number], [number, number]] });

describe('answerSign', () => {
  it('says nothing about a whole answer', () => {
    expect(answerSign({ truncated: false, warnings: [] })).toBeNull();
    expect(answerSign({})).toBeNull();
  });

  it('says nothing about a whole answer that carries a warning', () => {
    // A selector that matched nothing is a Problem, not a cut answer.
    expect(
      answerSign({ truncated: false, warnings: [{ message: '`"x"` matched no symbols' }] }),
    ).toBeNull();
  });

  it('shows the engine sentence of a read cut by its limit', () => {
    const sign = answerSign({
      truncated: false,
      incomplete: true,
      warnings: [{ message: READ_CUT, line_col: span(1) }],
    });
    expect(sign).toEqual({ kind: 'message', text: READ_CUT });
    expect(answerSignLabel(sign!)).toBe(READ_CUT);
  });

  it('counts the result-budget cut, whose sentence only the Report carries', () => {
    const sign = answerSign({ truncated: true, warnings: [] });
    expect(sign).toEqual({ kind: 'count', count: 1 });
    expect(answerSignLabel(sign!)).toBe('Partial answer: 1 warning in the Report');
  });

  it('counts the warnings the Report lists when several apply', () => {
    const sign = answerSign({
      truncated: true,
      incomplete: true,
      warnings: [{ message: READ_CUT, line_col: span(1) }],
    });
    expect(sign).toEqual({ kind: 'count', count: 2 });
    expect(answerSignLabel(sign!)).toBe('Partial answer: 2 warnings in the Report');
  });

  it('counts a sentence two statements earned on one line once, as the Report does', () => {
    const sign = answerSign({
      truncated: false,
      incomplete: true,
      warnings: [
        { message: READ_CUT, line_col: span(1) },
        { message: READ_CUT, line_col: span(1) },
        { message: READ_CUT, line_col: span(2) },
      ],
    });
    expect(sign).toEqual({ kind: 'count', count: 2 });
  });
});
