import { describe, expect, it } from 'vitest';
import { DEFAULT_QUERY } from './default-queries';

describe('the default query', () => {
  it('sets what holds for the whole query with a `context` line', () => {
    expect(DEFAULT_QUERY).toMatch(/^context hide\(/m);
    expect(DEFAULT_QUERY).not.toMatch(/preamble/i);
    // One `context` line of each kind: the projects are the statements' own.
    expect(DEFAULT_QUERY).not.toMatch(/^context project\(/m);
  });

  it('holds each project for the braces of its statement with a `context` line', () => {
    // A word on a statement acts on that statement only: the braces get the
    // project from a `context` line of their own.
    expect(DEFAULT_QUERY).toMatch(/project\("kubernetes"\) "main" \{\s*context project\("kubernetes"\)\s/);
    expect(DEFAULT_QUERY).toMatch(/project\("kueue"\) "main" \{\s*context project\("kueue"\)\s/);
    expect(DEFAULT_QUERY).not.toMatch(/inherit|ignore\(|@@/);
  });
});
