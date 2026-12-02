import { describe, expect, it } from 'vitest';
import { DEFAULT_QUERY } from './default-queries';

describe('the default query', () => {
  it('sets what holds for the whole query with a `context` line', () => {
    expect(DEFAULT_QUERY).toMatch(/^context hide\(/m);
    expect(DEFAULT_QUERY).not.toMatch(/preamble/i);
    // One `context` line of each kind: the projects are the statements' own.
    expect(DEFAULT_QUERY).not.toMatch(/^context project\(/m);
  });
});
