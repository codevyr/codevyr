/**
 * Reading the engine's answer to a `format=explain` request.
 *
 * A query that failed or was refused is still explained: the answer has the
 * status the other formats give the error (400, 504, …) and the explanation
 * as its body: its IR, the execution as far as the engine got, and then
 * `error:`. That is text to show, not a failed request. Only a body that is
 * not an explanation (an unknown parameter, a response too large) or no body
 * at all is an error.
 */

/** How an explanation starts: the whole one, the IR part, or a refusal. */
const EXPLANATION_STARTS = ['askl explain\n', '== IR ==\n', 'error:\n'];

/** Whether a response body is an explanation. */
export function isExplanation(body: string): boolean {
  return EXPLANATION_STARTS.some((start) => body.startsWith(start));
}

/** What the IR tab shows for one response: the text, or an error. */
export interface ExplanationText {
  content: string;
  error: string;
}

/** The text to show for a response with `ok`, `status` and `body`. */
export function readExplanation(ok: boolean, status: number, body: string): ExplanationText {
  if ((ok && body.length > 0) || isExplanation(body)) {
    return { content: body, error: '' };
  }
  return { content: '', error: body || `Request failed (${status})` };
}

/**
 * The legend (`legend=true`): the explanation's last section, the line
 * `legend:` and one line per token the explanation printed:
 * `     group  token  meaning`. The group says where the token stands on a
 * line (see `meaningsAt`).
 */
export type LegendGroup = 'op' | 'field' | 'role' | 'entry' | 'key' | 'word' | 'mode';

/** One line of the legend. */
export interface LegendEntry {
  group: LegendGroup;
  /** The token as written: a word, a key (`why=`) or a key and its word (`why=fits`). */
  token: string;
  /** The sentence the token stands for. */
  meaning: string;
}

/** The legend, by `group token` (`key why=fits`, `op core`). */
export type Legend = ReadonlyMap<string, LegendEntry>;

const LEGEND_GROUPS: readonly string[] = ['op', 'field', 'role', 'entry', 'key', 'word', 'mode'];

/** The legend's heading; a line that is `legend:` at the margin is nothing else. */
const LEGEND_HEADING = '\nlegend:\n';

/**
 * Split an explanation into the text to show and its legend. The text ends
 * where the legend's section starts (the blank line before it dropped); an
 * explanation without a legend is the text whole, with an empty legend.
 */
export function splitLegend(body: string): { text: string; legend: Legend } {
  const legend = new Map<string, LegendEntry>();
  // An empty legend leaves the heading as the body's last line.
  const withEnd = body.endsWith('\nlegend:') ? `${body}\n` : body;
  const at = withEnd.lastIndexOf(LEGEND_HEADING);
  if (at < 0) {
    return { text: body, legend };
  }
  for (const line of withEnd.slice(at + LEGEND_HEADING.length).split('\n')) {
    const entry = legendEntry(line);
    if (entry) {
      legend.set(`${entry.group} ${entry.token}`, entry);
    }
  }
  // `at` is the line break that ends the blank line before the heading.
  const text = withEnd[at - 1] === '\n' ? withEnd.slice(0, at) : withEnd.slice(0, at + 1);
  return { text, legend };
}

/** A legend line: group, token and meaning, split at the first two runs of spaces. */
function legendEntry(line: string): LegendEntry | null {
  const trimmed = line.trim();
  const groupEnd = trimmed.indexOf(' ');
  if (groupEnd < 0 || !LEGEND_GROUPS.includes(trimmed.slice(0, groupEnd))) {
    return null;
  }
  const rest = trimmed.slice(groupEnd).trimStart();
  const tokenEnd = rest.indexOf(' ');
  if (tokenEnd < 0) {
    return null;
  }
  return {
    group: trimmed.slice(0, groupEnd) as LegendGroup,
    token: rest.slice(0, tokenEnd),
    meaning: rest.slice(tokenEnd).trimStart(),
  };
}

/** What a hover shows: the word's span on its line and its legend entries. */
export interface TokenMeanings {
  /** Offsets on the line, `end` exclusive. */
  start: number;
  end: number;
  /** One entry, or for a key's word the key's entry, then the word's. */
  meanings: LegendEntry[];
}

/** A token whose meaning a tap opened: its line (0-based) and its span on it. */
export interface OpenToken {
  line: number;
  start: number;
  end: number;
}

/**
 * What a tap at `column` of line `line` leaves open, when `open` is the
 * token open before it (null: none): the token tapped when it has a
 * meaning (`meaningsAt`) and is not the open one; else nothing, so a second
 * tap on the open token, or a tap where nothing has a meaning, closes it.
 */
export function tapAt(
  lines: readonly string[],
  line: number,
  column: number,
  legend: Legend,
  open: OpenToken | null,
): OpenToken | null {
  const found = meaningsAt(lines, line, column, legend);
  if (!found) {
    return null;
  }
  if (open && open.line === line && open.start === found.start && open.end === found.end) {
    return null;
  }
  return { line, start: found.start, end: found.end };
}

/** The sections whose lines are prose, not tokens: the query, the notices, the failure. */
const PROSE_HEADINGS = ['query:', 'warnings:', 'error:'];

/** A record line (a statement's field, or a line belonging to the one above). */
const DETAIL_INDENT = '     ';
/** A context entry of a record. */
const ENTRY_INDENT = '       ';

/**
 * The legend entries for the word at `column` (0-based) of line `line` of
 * an explanation's `lines`, or null when the word has none. Where the word
 * stands on its line says its group:
 * - in `k=w`, the key part is key `k=`; the word `w` is key `k=` and then
 *   key `k=w`, or word `w` when the key has no such word;
 * - after ` : ` (the type), mode;
 * - the first word of a line at the margin or after `%n = ` / `Rk = `, op;
 *   indented 5 spaces, field, else op (`arm`, `test`, `kept`, … are
 *   operations); indented 7 spaces, entry;
 * - after `role`, role; any other bare word, word.
 * The query's own words (in backticks), headings (`start of %1:`, not the
 * keys after one) and the prose under `query:`, `warnings:` and `error:`
 * have none. A column just after a word counts as on it, as Monaco's own
 * word lookups do.
 */
export function meaningsAt(
  lines: readonly string[],
  line: number,
  column: number,
  legend: Legend,
): TokenMeanings | null {
  const text = lines[line];
  if (text === undefined || legend.size === 0 || inProse(lines, line)) {
    return null;
  }

  const body = bodyOf(text);
  if (!body) {
    return null;
  }
  const quoted = quotedColumns(text);
  if (!isWordChar(text[column]) && text[column] !== '=' && isWordChar(text[column - 1])) {
    column -= 1;
  }
  if (column < body.start || column >= text.length || text[column] === ' ' || quoted[column]) {
    return null;
  }

  // The type is last and holds no backtick, so its ` : ` is the last one.
  const typeAt = text.lastIndexOf(' : ');
  if (typeAt >= body.start && column >= typeAt + 3) {
    const word = wordAt(text, column);
    return word ? found(word, [legend.get(`mode ${word.text}`)]) : null;
  }

  // The attribute holding the column: its span between spaces, outside backticks.
  let start = column;
  while (start > body.start && !(text[start - 1] === ' ' && !quoted[start - 1])) start -= 1;
  let end = column;
  while (end < text.length && !(text[end] === ' ' && !quoted[end])) end += 1;
  const attr = text.slice(start, end);
  if (attr.startsWith('#')) {
    return null;
  }

  const eq = attr.indexOf('=');
  if (eq > 0 && !quoted[start + eq]) {
    const key = attr.slice(0, eq + 1);
    const keyEntry = legend.get(`key ${key}`);
    if (column <= start + eq) {
      return found({ start, end: start + eq + 1 }, [keyEntry]);
    }
    const word = wordAt(text, column);
    if (!word) {
      return null;
    }
    const wordEntry = legend.get(`key ${key}${word.text}`) ?? legend.get(`word ${word.text}`);
    return wordEntry ? found(word, [keyEntry, wordEntry]) : null;
  }

  const word = wordAt(text, column);
  if (!word) {
    return null;
  }
  if (start === body.start && body.first.length > 0) {
    const entry = body.first.map((group) => legend.get(`${group} ${word.text}`)).find(Boolean);
    return found(word, [entry]);
  }
  const before = text.slice(body.start, start).trimEnd();
  const group = before === 'role' || before.endsWith(' role') ? 'role' : 'word';
  return found(word, [legend.get(`${group} ${word.text}`)]);
}

/** Where a line's tokens start, and the groups its first word is looked up in. */
function bodyOf(text: string): { start: number; first: LegendGroup[] } | null {
  if (text.startsWith(ENTRY_INDENT)) {
    return text[ENTRY_INDENT.length] === ' ' ? null : { start: ENTRY_INDENT.length, first: ['entry'] };
  }
  if (text.startsWith(DETAIL_INDENT)) {
    return text[DETAIL_INDENT.length] === ' ' ? null : { start: DETAIL_INDENT.length, first: ['field', 'op'] };
  }
  if (text.length === 0 || text.startsWith(' ') || text.startsWith('==')) {
    return null;
  }
  const named = text.indexOf(' = ');
  if (named > 1 && (text[0] === '%' || text[0] === 'R') && text.slice(1, named).split('').every(isDigit)) {
    return { start: named + 3, first: ['op'] };
  }
  // A heading: a label (words and refs, no key, no quote) ending in `:`,
  // then its keys. A line's type is ` : `, with a space before the colon.
  const colon = text.indexOf(':');
  const label = text.slice(0, colon);
  if (
    colon > 0 &&
    text[colon - 1] !== ' ' &&
    (colon + 1 === text.length || text[colon + 1] === ' ') &&
    !label.includes('=') &&
    !label.includes('`')
  ) {
    return { start: colon + 1, first: [] };
  }
  return { start: 0, first: ['op'] };
}

/** Whether a line lies in a prose section: under its heading, indented or blank. */
function inProse(lines: readonly string[], line: number): boolean {
  for (let i = line; i >= 0; i -= 1) {
    const text = lines[i];
    if (text.length > 0 && !text.startsWith(' ')) {
      return i !== line && PROSE_HEADINGS.includes(text);
    }
  }
  return false;
}

/** For each column, whether it lies between backticks (the backticks included). */
function quotedColumns(text: string): boolean[] {
  const quoted: boolean[] = [];
  let open = false;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '`') {
      open = !open;
      quoted.push(true);
    } else {
      quoted.push(open);
    }
  }
  return quoted;
}

function isLower(char: string | undefined): boolean {
  return char !== undefined && char >= 'a' && char <= 'z';
}

function isDigit(char: string | undefined): boolean {
  return char !== undefined && char >= '0' && char <= '9';
}

function isWordChar(char: string | undefined): boolean {
  return isLower(char) || isDigit(char) || char === '_' || (char !== undefined && char >= 'A' && char <= 'Z');
}

/** The word around `column`: a token word starts with a lowercase letter. */
function wordAt(text: string, column: number): { start: number; end: number; text: string } | null {
  if (!isWordChar(text[column])) {
    return null;
  }
  let start = column;
  while (isWordChar(text[start - 1])) start -= 1;
  let end = column;
  while (isWordChar(text[end])) end += 1;
  const word = text.slice(start, end);
  const isToken = isLower(word[0]) && word.split('').every((char) => isLower(char) || isDigit(char) || char === '_');
  return isToken ? { start, end, text: word } : null;
}

function found(
  span: { start: number; end: number },
  entries: (LegendEntry | undefined)[],
): TokenMeanings | null {
  const meanings = entries.filter((entry): entry is LegendEntry => entry !== undefined);
  return meanings.length > 0 ? { start: span.start, end: span.end, meanings } : null;
}
