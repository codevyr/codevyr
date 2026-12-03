import { describe, it, expect } from 'vitest';
import { isExplanation, readExplanation } from './explanation';

const PLAN = 'statements:\n%1 = statement `"a"` line 1 : Set<Instance, whole> 1 (1 symbol)\n';
const WHOLE = 'askl explain\nlimits: read cap 1000, probe cap 1000, edge cap 0\n';
const REFUSED = 'error:\n      --> 1:5\n';

describe('isExplanation', () => {
  it('knows the whole explanation, the plan sections and a refusal', () => {
    expect(isExplanation(WHOLE)).toBe(true);
    expect(isExplanation(PLAN)).toBe(true);
    expect(isExplanation(REFUSED)).toBe(true);
  });

  it('is not anything else', () => {
    expect(isExplanation('')).toBe(false);
    expect(isExplanation("unknown sections 'x'; expected 'plan' or 'all'")).toBe(false);
    expect(isExplanation('Response too large')).toBe(false);
  });
});

describe('readExplanation', () => {
  it('shows a successful explanation as text', () => {
    expect(readExplanation(true, 200, PLAN)).toEqual({ content: PLAN, error: '' });
  });

  it('shows the explanation of a failed query as text, not as an error', () => {
    const failed = `${PLAN}\nerror:\n     = loc: no file matching\n`;
    expect(readExplanation(false, 400, failed)).toEqual({ content: failed, error: '' });
    expect(readExplanation(false, 400, REFUSED)).toEqual({ content: REFUSED, error: '' });
    expect(readExplanation(false, 504, WHOLE)).toEqual({ content: WHOLE, error: '' });
  });

  it('is an error when the body is not an explanation', () => {
    expect(readExplanation(false, 400, "unknown sections 'x'; expected 'plan' or 'all'")).toEqual({
      content: '',
      error: "unknown sections 'x'; expected 'plan' or 'all'",
    });
    expect(readExplanation(false, 413, 'Response too large')).toEqual({
      content: '',
      error: 'Response too large',
    });
  });

  it('is an error when the body is empty', () => {
    expect(readExplanation(false, 502, '')).toEqual({ content: '', error: 'Request failed (502)' });
    expect(readExplanation(true, 200, '')).toEqual({ content: '', error: 'Request failed (200)' });
  });
});
