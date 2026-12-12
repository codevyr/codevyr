import { describe, it, expect } from 'vitest';
import { NO_RUN, nextRun } from './query_run';

// The tabs that show an answer to the last run (IR, Report) fetch when the
// run they are given changes. React compares that value with Object.is, both
// in setState (an equal value is no update) and in an effect's dependencies:
// a run keyed by its text alone never changes when the same text runs again.
describe('a run of a query', () => {
  it('is a new value when the same text runs again', () => {
    const first = nextRun(NO_RUN, '"kfree"');
    const second = nextRun(first, '"kfree"');
    expect(Object.is(first, second)).toBe(false);
    expect(second.id).not.toBe(first.id);
    expect(second.text).toBe(first.text);
  });

  it('keeps the text it ran', () => {
    expect(nextRun(NO_RUN, 'func').text).toBe('func');
  });

  it('starts from no run, which has no text', () => {
    expect(NO_RUN.text).toBe('');
    expect(nextRun(NO_RUN, '').id).not.toBe(NO_RUN.id);
  });
});
