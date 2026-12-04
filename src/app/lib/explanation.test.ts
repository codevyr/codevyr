import { describe, it, expect } from 'vitest';
import { isExplanation, readExplanation } from './explanation';

const IR = '== IR ==\n%1 = statement `"a"` line 1 : Set<Instance>\n     in       top level\ncore %1\n';
const WHOLE = `askl explain\nquery:\n   1 | "a"\n\n${IR}\n== execution ==\nlimits: read cap 1000, probe cap 1000, edge cap 0\n`;
const REFUSED = 'error:\n      --> 1:5\n';
const OLD_PLAN = 'statements:\n%1 = statement `"a"` line 1 : Set<Instance, whole> 1 (1 symbol)\n';

describe('isExplanation', () => {
  it('knows the whole explanation, the IR part and a refusal', () => {
    expect(isExplanation(WHOLE)).toBe(true);
    expect(isExplanation(IR)).toBe(true);
    expect(isExplanation(REFUSED)).toBe(true);
  });

  it('is not anything else', () => {
    expect(isExplanation('')).toBe(false);
    expect(isExplanation("unknown sections 'plan'; expected 'ir' or 'all'")).toBe(false);
    expect(isExplanation('Response too large')).toBe(false);
  });

  it('is not the old plan sections', () => {
    expect(isExplanation(OLD_PLAN)).toBe(false);
  });
});

describe('readExplanation', () => {
  it('shows a successful explanation as text', () => {
    expect(readExplanation(true, 200, IR)).toEqual({ content: IR, error: '' });
  });

  it('shows the explanation of a failed query as text, not as an error', () => {
    const failed = `${WHOLE}\nerror:\n     = loc: no file matching\n`;
    expect(readExplanation(false, 400, failed)).toEqual({ content: failed, error: '' });
    expect(readExplanation(false, 400, REFUSED)).toEqual({ content: REFUSED, error: '' });
    expect(readExplanation(false, 504, WHOLE)).toEqual({ content: WHOLE, error: '' });
  });

  it('is an error when the body is not an explanation', () => {
    expect(readExplanation(false, 400, "unknown sections 'plan'; expected 'ir' or 'all'")).toEqual({
      content: '',
      error: "unknown sections 'plan'; expected 'ir' or 'all'",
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
