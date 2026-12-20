import { describe, it, expect } from 'vitest';
import { isExplanation, meaningsAt, readExplanation, splitLegend, tapAt } from './explanation';

const IR = '== IR ==\n%1 = statement `"a"` line=1 : Set<Instance>\n     in       top\ncore %1\n';
const WHOLE = `askl explain\nquery:\n   1 | "a"\n\n${IR}\n== execution ==\nlimits: read=1000 keeps=10000 probe=1000 edge=0 symbols=100\n`;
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

// A legend as the engine prints it (`legend=true`): the entries these tests
// look up, copied from the engine's answers.
const LEGEND = [
  'legend:',
  '     op    arm                  one arm of a walk: the relation it walks (refs or has), its kind, its budget, the row type it visits and, when counted, how many it reaches',
  '     op    core                 a core: the required statements of one top-level statement, read together, joined by their conditions (lines=)',
  '     op    probe                a probe of a statement: a read kept to the probe cap as a statement\'s read is to the read cap (its symbols, then their rows) that finds the instances the statement selects: whole when it has at most the probe cap in symbols and their rows fit 10 × the probe cap',
  '     op    read                 a read: named Rk, a read the placement planned; named Sk, a stage read the placement planned for a core read in stages; named %n, one SQL statement the engine issued',
  '     op    request              the request\'s wall time, and what its statements took summed (they may overlap)',
  '     op    statement            a statement of the query, numbered in pre-order: its own words, the line they start on, its row type',
  '     op    totals               the size of the engine\'s answer: its instances and symbols before the request\'s symbol cap, how many symbols it shows, and the references, edges and containment read among those; before the listing cap',
  '     field context              the record of its block: what the context lines of the blocks around it hold for it',
  '     field own                  the terms it wrote itself',
  '     field relates              its relationship to the statement it is in',
  '     field role                 its role, required or optional, and for a required statement why it is required (why=)',
  '     role  required             it must have rows for its parent to keep a row: it names a start, is written with some, or lies between two that do',
  '     entry project              the project setting in force',
  '     key   read=                the read cap, in symbols: every read that keeps a statement\'s rows (its own read, a compiled core\'s, a derive\'s) keeps the rows of at most this many symbols, every row of each, within keeps= rows; past the cap in symbols it is cut, past keeps= with every symbol found not every instance of them is read (a derive, which counts its symbols over rows read to keeps=, is cut)',
  '     key   root=                the statement the core is read from',
  '     key   step=                the step it was issued in',
  '     key   step=probe           issued for the probe it names (probe:%n)',
  '     key   text=                the source as written',
  '     key   why=                 why it is so: one of the words written after why=',
  '     key   why=cheapest         of every statement the core can be read from, the one whose read works the least (rows over the budget they are read under, summed; a range certainly below another first, else measured, else guessed, unknown the largest), a tie to the lower number; rows=: its own count',
  '     key   why=start            it names where to start: a name, a glob, or a source that is not all',
  '     word  bare                 no relationship word was written: the edge read is the bare one',
  '     word  cached_read          a read through the result cache',
  '     word  none                 nothing: no statement, no term, no relationship, no walk counted',
  '     mode  whole                it holds every row it asks for',
  '',
].join('\n');

const EXPLAINED = [
  'askl explain',
  'query:',
  '   1 | mod("modx") { some { "lock" } }',
  '',
  '== IR ==',
  '%1 = statement `mod("modx") { … }` line=1 : Set<Instance>',
  '     role     required why=start',
  '     own      `mod("modx")`',
  '     relates  has|refs|declares|holds bare',
  '     context',
  '       project `project("linux")` line=1',
  '%2 = operand %1 source=materialised text=`loc("a.c", 1)` : Set<Instance>',
  'core %1 %2 %3 lines=%4,%5',
  '',
  '== execution ==',
  'limits: read=5 keeps=50 probe=5 edge=0 symbols=100',
  '',
  'start of %1:',
  'probes:',
  '%7 = probe %1 : Set<Instance, whole> 1',
  '%8 = read %1 step=probe:%7 cached_read plain miss #dca488b56bf01fed nolimit took=0.900ms',
  'placement:',
  'core %1 %2 %3 root=%1 why=cheapest rows=1',
  'R3 = read %4 driver=walk from=%1 work=~1/500000,~1/500000 kept=? known=guess,unknown actual=1 : runtime',
  '     arm refs kind=extent budget=500000 visits=Reference count=1',
  'own reads:',
  '%9 = read %1 step=own cached_read persistent miss #40fcba63cf0eafc8 limit=2 rows=1 took=1.029ms : whole',
  '',
  'answer:',
  '     totals instances=3 symbols=3 shown=3 references=2 edges=2 containment=1',
  'warnings:',
  '     none',
  '',
  'error:',
  '       = loc: no file matching \'a.c\' found in index',
  '',
  '     Check query syntax: names `"name"`, scope `project("p")`.',
  '',
  'time:',
  '     request took=32.241ms statements=29 summed=37.025ms',
  '',
].join('\n');

describe('splitLegend', () => {
  it('splits the legend from the explanation', () => {
    const { text, legend } = splitLegend(`${EXPLAINED}\n${LEGEND}`);
    expect(text).toBe(EXPLAINED);
    expect(text).not.toContain('legend:');
    expect(legend.get('key why=cheapest')).toEqual({
      group: 'key',
      token: 'why=cheapest',
      meaning:
        'of every statement the core can be read from, the one whose read works the least (rows over the budget ' +
        'they are read under, summed; a range certainly below another first, else measured, else guessed, unknown ' +
        'the largest), a tie to the lower number; rows=: its own count',
    });
    expect(legend.get('op core')?.meaning).toBe(
      'a core: the required statements of one top-level statement, read together, joined by their conditions (lines=)',
    );
    expect(legend.size).toBe(LEGEND.trim().split('\n').length - 1);
  });

  it('an explanation without a legend is shown whole', () => {
    for (const body of [EXPLAINED, IR, REFUSED]) {
      const { text, legend } = splitLegend(body);
      expect(text).toBe(body);
      expect(legend.size).toBe(0);
    }
  });

  it('an error alone with an empty legend is the error', () => {
    const { text, legend } = splitLegend(`${REFUSED}\nlegend:\n`);
    expect(text).toBe(REFUSED);
    expect(legend.size).toBe(0);
  });
});

describe('meaningsAt', () => {
  const lines = EXPLAINED.split('\n');
  const { legend } = splitLegend(`${EXPLAINED}\n${LEGEND}`);
  /** The legend's entry for `group token`. */
  const meaning = (key: string) => legend.get(key)!;

  /** The meanings shown over `needle` (its `offset`-th character) on the line that starts with `start`. */
  function hover(start: string, needle: string, offset = 0) {
    const index = lines.findIndex((line) => line.startsWith(start));
    expect(index, start).toBeGreaterThanOrEqual(0);
    const column = lines[index].indexOf(needle);
    expect(column, needle).toBeGreaterThanOrEqual(0);
    return meaningsAt(lines, index, column + offset, legend);
  }

  it('the hover of why=cheapest is its sentence', () => {
    const got = hover('core %1 %2 %3 root', 'cheapest', 2);
    expect(got?.meanings).toEqual([meaning('key why='), meaning('key why=cheapest')]);
    const line = lines.find((l) => l.startsWith('core %1 %2 %3 root'))!;
    expect(line.slice(got!.start, got!.end)).toBe('cheapest');
  });

  it('the hover of a key is the key', () => {
    const got = hover('core %1 %2 %3 root', 'why=');
    expect(got?.meanings).toEqual([meaning('key why=')]);
    const line = lines.find((l) => l.startsWith('core %1 %2 %3 root'))!;
    expect(line.slice(got!.start, got!.end)).toBe('why=');
    expect(hover('core %1 %2 %3 root', 'why=', 3)?.meanings).toEqual([meaning('key why=')]);
  });

  it('a value that is a word of its key, written before a ref, is its key word', () => {
    expect(hover('%8 = read', 'probe:')?.meanings).toEqual([meaning('key step='), meaning('key step=probe')]);
  });

  it('a value without a key word falls back to the word', () => {
    expect(hover('     relates', 'bare')?.meanings).toEqual([meaning('word bare')]);
  });

  it('the hover of a mode after " : " is the mode', () => {
    expect(hover('%9 = read', ': whole', 2)?.meanings).toEqual([meaning('mode whole')]);
    expect(hover('%7 = probe', 'whole')?.meanings).toEqual([meaning('mode whole')]);
    expect(hover('%7 = probe', 'Instance')).toBeNull();
  });

  it('the first word of a value or of a line at the margin is an op', () => {
    expect(hover('%1 = statement', 'statement')?.meanings).toEqual([meaning('op statement')]);
    expect(hover('%7 = probe', 'probe')?.meanings).toEqual([meaning('op probe')]);
    expect(hover('R3 = read', 'read')?.meanings).toEqual([meaning('op read')]);
    expect(hover('core %1 %2 %3 lines', 'core')?.meanings).toEqual([meaning('op core')]);
  });

  it('the first word of a record line is a field, else an op', () => {
    expect(hover('     role', 'role')?.meanings).toEqual([meaning('field role')]);
    expect(hover('     context', 'context')?.meanings).toEqual([meaning('field context')]);
    expect(hover('     arm', 'arm')?.meanings).toEqual([meaning('op arm')]);
    expect(hover('     totals', 'totals')?.meanings).toEqual([meaning('op totals')]);
  });

  it('the first word of a context entry is an entry', () => {
    expect(hover('       project', 'project')?.meanings).toEqual([meaning('entry project')]);
  });

  it('the word after role is a role', () => {
    expect(hover('     role', 'required')?.meanings).toEqual([meaning('role required')]);
  });

  it('any other bare word is a word', () => {
    expect(hover('%8 = read', 'cached_read')?.meanings).toEqual([meaning('word cached_read')]);
  });

  it('a word in backticks has no hover', () => {
    expect(hover('     own', 'modx')).toBeNull();
    expect(hover('%1 = statement', 'mod(')).toBeNull();
    expect(hover('%2 = operand', 'loc')).toBeNull();
    expect(hover('%2 = operand', 'text=')?.meanings).toEqual([meaning('key text=')]);
  });

  it('a word not in the legend has no hover', () => {
    expect(hover('     relates', 'has')).toBeNull();
    expect(hover('%8 = read', 'plain')).toBeNull();
    expect(hover('%1 = statement', 'line=')).toBeNull();
    expect(hover('askl explain', 'askl')).toBeNull();
  });

  it('what is not a word has no hover', () => {
    expect(hover('core %1 %2 %3 root', '%1', 1)).toBeNull();
    expect(hover('core %1 %2 %3 root', 'root=%1', 6)).toBeNull();
    expect(hover('%8 = read', '#dca4', 1)).toBeNull();
    expect(hover('%9 = read', 'rows=1 ', 3)).toBeNull();
  });

  it('a heading has no hover; its keys do', () => {
    expect(hover('start of %1:', 'start')).toBeNull();
    expect(hover('probes:', 'probes')).toBeNull();
    expect(hover('== IR ==', 'IR')).toBeNull();
    expect(hover('limits:', 'limits')).toBeNull();
    expect(hover('limits:', 'read=')?.meanings).toEqual([meaning('key read=')]);
  });

  it('the prose sections have no hover', () => {
    expect(hover('   1 | mod', 'some')).toBeNull();
    expect(hover('     none', 'none')).toBeNull();
    expect(hover("       = loc: no file", 'loc')).toBeNull();
    expect(hover('     Check query', 'scope')).toBeNull();
    expect(hover('     request', 'request')?.meanings).toEqual([meaning('op request')]);
  });

  it('nothing has a hover without a legend', () => {
    const index = lines.findIndex((line) => line.startsWith('core %1 %2 %3 root'));
    expect(meaningsAt(lines, index, lines[index].indexOf('cheapest'), new Map())).toBeNull();
  });

  it('a relationship word is looked up as a word, each of a choice on its own', () => {
    // The engine prints a relationship word as a word (this is its entry
    // for `has`); `relates` and `arm` show it. LEGEND above leaves it out.
    const { legend: withHas } = splitLegend(
      `${EXPLAINED}\nlegend:\n     word  has                  the relationship word has: asks for containment, the parent contains the child\n`,
    );
    const at = (start: string, needle: string) => {
      const index = lines.findIndex((line) => line.startsWith(start));
      return meaningsAt(lines, index, lines[index].indexOf(needle), withHas);
    };
    expect(at('     relates', 'has')?.meanings).toEqual([withHas.get('word has')]);
    expect(at('     relates', 'refs')).toBeNull();
  });
});

describe('tapAt', () => {
  const lines = EXPLAINED.split('\n');
  const { legend } = splitLegend(`${EXPLAINED}\n${LEGEND}`);

  /** Where `needle` stands on the line that starts with `start`, `offset` characters in. */
  function place(start: string, needle: string, offset = 0) {
    const line = lines.findIndex((text) => text.startsWith(start));
    expect(line, start).toBeGreaterThanOrEqual(0);
    const column = lines[line].indexOf(needle);
    expect(column, needle).toBeGreaterThanOrEqual(0);
    return { line, column: column + offset };
  }

  it('a tap on a token with a meaning opens it', () => {
    const { line, column } = place('core %1 %2 %3 root', 'cheapest', 1);
    const open = tapAt(lines, line, column, legend, null);
    expect(open).toEqual({ line, start: lines[line].indexOf('cheapest'), end: lines[line].indexOf('cheapest') + 8 });
  });

  it('a second tap on the open token closes it, wherever on the token', () => {
    const first = place('core %1 %2 %3 root', 'cheapest', 0);
    const open = tapAt(lines, first.line, first.column, legend, null);
    const second = place('core %1 %2 %3 root', 'cheapest', 3);
    expect(tapAt(lines, second.line, second.column, legend, open)).toBeNull();
  });

  it('a tap on another token with a meaning opens that one instead', () => {
    const first = place('core %1 %2 %3 root', 'cheapest');
    const open = tapAt(lines, first.line, first.column, legend, null);
    const other = place('     role', 'required');
    expect(tapAt(lines, other.line, other.column, legend, open)).toEqual({
      line: other.line,
      start: other.column,
      end: other.column + 'required'.length,
    });
  });

  it('a tap on the same word on another line is another token', () => {
    const first = place('%1 = statement', 'statement');
    const open = tapAt(lines, first.line, first.column, legend, null);
    expect(open).not.toBeNull();
    const key = place('core %1 %2 %3 root', 'why=');
    const keyOpen = tapAt(lines, key.line, key.column, legend, open);
    expect(keyOpen?.line).toBe(key.line);
  });

  it('a tap where nothing has a meaning closes what is open, and opens nothing', () => {
    const first = place('core %1 %2 %3 root', 'cheapest');
    const open = tapAt(lines, first.line, first.column, legend, null);
    for (const [start, needle] of [
      ['     own', 'modx'],
      ['     relates', 'has'],
      ['start of %1:', 'start'],
      ['core %1 %2 %3 root', '%1'],
    ]) {
      const { line, column } = place(start, needle);
      expect(tapAt(lines, line, column, legend, open), needle).toBeNull();
      expect(tapAt(lines, line, column, legend, null), needle).toBeNull();
    }
  });

  it('a tap past the end of the text closes what is open', () => {
    const first = place('core %1 %2 %3 root', 'cheapest');
    const open = tapAt(lines, first.line, first.column, legend, null);
    expect(tapAt(lines, lines.length + 3, 0, legend, open)).toBeNull();
  });
});
