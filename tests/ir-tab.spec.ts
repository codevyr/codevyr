import { test, expect, Page, Request } from '@playwright/test';
import { loadApp, setEditorQuery, skeletonFromFixture, submitQuery } from './test-utils';

// The IR tab asks the engine for the explanation of the last executed query
// (`/query?…&format=explain&sections=…`) and shows it as text: by default
// its IR part (`sections=ir`, computed from the query without running it),
// on its switch the IR and the execution (`sections=all`). The network is
// mocked (the dev server may run an engine that knows neither): the graph
// request answers a one-node skeleton (or a parse error for FAILING), the
// explain request answers text in the engine's two-part format, ending with
// its legend (`legend=true`), as the engine answered these queries. The tab
// shows the text without the legend, and a token's sentence on hover.

const GOOD = '"kfree"';
const FAILING = 'loc("nonexistent_file.c", 1)';

const IR = [
  '== IR ==',
  '%1 = statement `"kfree"` line=1 : Set<Instance>',
  '     in       top',
  '     role     required why=start',
  '     own      `"kfree"`',
  '     relates  none',
  '     context  none',
  'core %1',
  '',
  'legend:',
  '     op    core                 a core: the required statements of one top-level statement, read together, joined by their conditions (lines=)',
  '     op    statement            a statement of the query, numbered in pre-order: its own words, the line they start on, its row type',
  '     field context              the record of its block: what the context lines of the blocks around it hold for it',
  '     field in                   the statement whose braces hold it; top when none does',
  '     field own                  the terms it wrote itself',
  '     field relates              its relationship to the statement it is in',
  '     field role                 its role, required or optional, and for a required statement why it is required (why=)',
  '     role  required             it must have rows for its parent to keep a row: it names a start, is written with some, or lies between two that do',
  '     key   line=                the line of the query it is written on, as numbered under query:',
  '     key   why=                 why it is so: one of the words written after why=',
  '     key   why=start            it names where to start: a name, a glob, or a source that is not all',
  '     word  none                 nothing: no statement, no term, no relationship, no walk counted',
  "     word  top                  at the top level: in no statement's braces",
  '',
].join('\n');

const ALL = [
  'askl explain',
  'query:',
  '   1 | "kfree"',
  '',
  '== IR ==',
  '%1 = statement `"kfree"` line=1 : Set<Instance>',
  '     in       top',
  '     role     required why=start',
  '     own      `"kfree"`',
  '     relates  none',
  '     context  none',
  'core %1',
  '',
  '== execution ==',
  'limits: read=1000 keeps=10000 probe=1000 edge=0 symbols=100',
  'budgets: target=30000 extent=500000 all=10000 tests=48 depth=8',
  '',
  'preparation:',
  '%2 = read cached_read plain miss #bfc7f4e051b644ca nolimit took=1.081ms',
  '',
  'start of %1:',
  'probes:',
  '%3 = probe %1 : Set<Instance, whole> 8',
  '%4 = read %1 step=probe:%3 cached_read plain miss #229e6c2cee5a5603 nolimit took=1.877ms',
  'placement:',
  'core %1 root=%1 why=cheapest rows=8',
  'R1 = read %1 driver=own work=8/500000 kept=8 known=measured,measured actual=8 : whole',
  'own reads:',
  '%5 = read %1 step=own cached_read persistent miss #40fcba63cf0eafc8 limit=9 rows=8 took=1.029ms : whole',
  '',
  'results:',
  'value %1 symbols=4 : Set<Instance, whole> 8',
  '',
  'after the statements:',
  '%6 = read step=answer cached_read persistent miss #99059e42762a30eb nolimit took=2.442ms',
  '%7 = read step=answer cached_read persistent miss #3ff7ece912e8cf58 nolimit took=1.985ms',
  '',
  'answer:',
  '     totals instances=8 symbols=4 shown=4 references=1 edges=1 containment=0',
  'warnings:',
  '     none',
  '',
  'time:',
  '     request took=9.228ms statements=5 summed=8.414ms',
  'slowest:',
  '     slow %6 took=2.442ms step=answer cached_read persistent #99059e42762a30eb',
  '     slow %7 took=1.985ms step=answer cached_read persistent #3ff7ece912e8cf58',
  '     slow %4 took=1.877ms for=%1 step=probe:%3 cached_read plain #229e6c2cee5a5603',
  '     slow %2 took=1.081ms cached_read plain #bfc7f4e051b644ca',
  '     slow %5 took=1.029ms for=%1 step=own cached_read persistent #40fcba63cf0eafc8',
  '',
  'legend:',
  '     op    core                 a core: the required statements of one top-level statement, read together, joined by their conditions (lines=)',
  "     op    probe                a probe of a statement: a read kept to the probe cap as a statement's read is to the read cap (its symbols, then their rows) that finds the instances the statement selects: whole when it has at most the probe cap in symbols and their rows fit 10 × the probe cap",
  '     op    read                 a read: named Rk, a read the placement planned; named Sk, a stage read the placement planned for a core read in stages; named %n, one SQL statement the engine issued',
  "     op    request              the request's wall time, and what its statements took summed (they may overlap)",
  '     op    slow                 one of the SQL statements that took longest',
  '     op    statement            a statement of the query, numbered in pre-order: its own words, the line they start on, its row type',
  "     op    totals               the size of the engine's answer: its instances and symbols before the request's symbol cap, how many symbols it shows, and the references, edges and containment read among those; before the listing cap",
  "     op    value                a statement's value: the instances it selected in the end",
  '     field context              the record of its block: what the context lines of the blocks around it hold for it',
  '     field in                   the statement whose braces hold it; top when none does',
  '     field own                  the terms it wrote itself',
  '     field relates              its relationship to the statement it is in',
  '     field role                 its role, required or optional, and for a required statement why it is required (why=)',
  '     role  required             it must have rows for its parent to keep a row: it names a start, is written with some, or lies between two that do',
  '     key   actual=              on a placed read, how many rows of the statement its kept= counts the executed read kept after the rest of its read narrowed them: at most what it kept itself, so it contradicts kept= only by exceeding its upper end',
  '     key   all=                 the budget of a core nothing names a start of: the most rows its driver and each walk from it read',
  '     key   containment=         how many containment edges',
  "     key   depth=               how many levels down tests nest: a test's level; under budgets:, the most one read may nest; on a stop, how deep a read would nest",
  '     key   driver=              what drives the read',
  '     key   driver=own           its own words, through the index',
  '     key   edge=                on a condition, the relationship words its test admits; under limits:, the edge cap per symbol (0: none)',
  '     key   edges=               how many edges the references are drawn as',
  '     key   extent=              the budget of an extent walk and of each drive from a walk into the tables, in rows',
  '     key   for=                 the statement it was issued for',
  '     key   instances=           how many instances the answer holds',
  "     key   keeps=               under limits:, the most rows a statement's read keeps (10 × the read cap; a probe's, 10 × the probe cap); a read past it with every symbol found has not read every instance of them, a lower bound of rows",
  '     key   kept=                on a placed read, what the estimator said it keeps of the statement it reads (a walk: the statement it reaches) before it ran: n measured, l..h or ..h a bound, l.. at least l, ~g a guess, ? unknown',
  '     key   known=               on a placed read, how its work= and its kept= are known, in that order: measured, bound, atleast, guess or unknown',
  '     key   known=measured       exactly: counted, or read whole',
  '     key   limit=               the limit its rows are compared with: as many rows as the limit means it was cut',
  '     key   line=                the line of the query it is written on, as numbered under query:',
  '     key   probe=               the probe cap, in symbols: a probe resolves a statement of at most this many symbols whose rows fit 10 × this',
  "     key   read=                the read cap, in symbols: every read that keeps a statement's rows (its own read, a compiled core's, a derive's) keeps the rows of at most this many symbols, every row of each, within keeps= rows; past the cap in symbols it is cut, past keeps= with every symbol found not every instance of them is read (a derive, which counts its symbols over rows read to keeps=, is cut)",
  '     key   references=          how many references',
  '     key   root=                the statement the core is read from',
  "     key   rows=                how many rows: on a placed core, its root's; on a read, how many it returned (?: it never returned)",
  "     key   shown=               how many of the answer's symbols it shows under the symbol cap",
  '     key   statements=          how many SQL statements',
  '     key   step=                the step it was issued in',
  "     key   step=answer          the edges and the containment drawn between the answer's rows",
  "     key   step=own             the statement's own read",
  '     key   step=probe           issued for the probe it names (probe:%n)',
  '     key   summed=              what they took summed',
  '     key   symbols=             how many symbols; under limits:, the symbol cap per statement: the answer shows at most this many symbols of each statement and reads its edges among them (0: none)',
  '     key   target=              the budget of a walk from a target, in references',
  '     key   tests=               how many tests: under budgets:, the most one read may hold; on a stop, how many a read would hold',
  '     key   took=                how long it took',
  '     key   why=                 why it is so: one of the words written after why=',
  '     key   why=cheapest         of every statement the core can be read from, the one whose read works the least (rows over the budget they are read under, summed; a range certainly below another first, else measured, else guessed, unknown the largest), a tie to the lower number; rows=: its own count',
  '     key   why=start            it names where to start: a name, a glob, or a source that is not all',
  '     key   work=                on a placed read, what the estimator said it reads before it ran: per arm of a walk (one for an own read), in order; on an alternative, per read its way would make (its own rows first when it reads them, then each arm of each walk from rows in hand, outward), in order; the rows over the budget they are a share of, rows/budget; the rows n measured, l..h or ..h a bound, l.. at least l, ~g a guess, ? unknown',
  '     word  cached_read          a read through the result cache',
  '     word  miss                 the database answered it',
  '     word  nolimit              no limit: it returns what it asks for',
  '     word  none                 nothing: no statement, no term, no relationship, no walk counted',
  '     word  persistent           the persistent half of a layered read',
  '     word  plain                the plain branch: no layer',
  "     word  top                  at the top level: in no statement's braces",
  '     mode  whole                it holds every row it asks for',
  '',
].join('\n');

const FAILED_IR = [
  '== IR ==',
  '%1 = statement `loc("nonexistent_file.c", 1)` line=1 : Set<Instance>',
  '     in       top',
  '     role     required why=start',
  '     own      `loc("nonexistent_file.c", 1)`',
  '     relates  none',
  '     context  none',
  '%2 = operand %1 source=materialised text=`loc("nonexistent_file.c", 1)` : Set<Instance>',
  'core %1',
  '',
  'legend:',
  '     op    core                 a core: the required statements of one top-level statement, read together, joined by their conditions (lines=)',
  "     op    operand              a source of a statement: a label's value, a materialised layer, or every row",
  '     op    statement            a statement of the query, numbered in pre-order: its own words, the line they start on, its row type',
  '     field context              the record of its block: what the context lines of the blocks around it hold for it',
  '     field in                   the statement whose braces hold it; top when none does',
  '     field own                  the terms it wrote itself',
  '     field relates              its relationship to the statement it is in',
  '     field role                 its role, required or optional, and for a required statement why it is required (why=)',
  '     role  required             it must have rows for its parent to keep a row: it names a start, is written with some, or lies between two that do',
  '     key   line=                the line of the query it is written on, as numbered under query:',
  '     key   source=              where its rows come from',
  '     key   source=materialised  the rows a source materialised into an ephemeral layer',
  '     key   text=                the source as written',
  '     key   why=                 why it is so: one of the words written after why=',
  '     key   why=start            it names where to start: a name, a glob, or a source that is not all',
  '     word  none                 nothing: no statement, no term, no relationship, no walk counted',
  "     word  top                  at the top level: in no statement's braces",
  '',
].join('\n');

// Its populate and slowest lines shortened.
const FAILED_ALL = [
  'askl explain',
  'query:',
  '   1 | loc("nonexistent_file.c", 1)',
  '',
  '== IR ==',
  '%1 = statement `loc("nonexistent_file.c", 1)` line=1 : Set<Instance>',
  '     in       top',
  '     role     required why=start',
  '     own      `loc("nonexistent_file.c", 1)`',
  '     relates  none',
  '     context  none',
  '%2 = operand %1 source=materialised text=`loc("nonexistent_file.c", 1)` : Set<Instance>',
  'core %1',
  '',
  '== execution ==',
  'limits: read=1000 keeps=10000 probe=1000 edge=0 symbols=100',
  'budgets: target=30000 extent=500000 all=10000 tests=48 depth=8',
  '',
  'preparation:',
  '%3 = read cached_read plain miss #bfc7f4e051b644ca nolimit took=0.376ms',
  '',
  'start of %1:',
  'materialise:',
  '%4 = populate %1 step=materialise layer_populate #a8402858d4f1e1d2 nolimit took=0.137ms',
  '%5 = populate %1 step=materialise layer_populate #a8402858d4f1e1d2 nolimit took=0.227ms',
  '%6 = populate %1 step=materialise layer_populate #a8402858d4f1e1d2 nolimit took=0.238ms',
  '',
  'error:',
  '      --> 1:1',
  '       |',
  '     1 | loc("nonexistent_file.c", 1)',
  '       | ^--------------------------^',
  '       |',
  "       = loc: no file matching 'nonexistent_file.c' found in index",
  '',
  '     Check query syntax: names `"name"`, callees `"x" { }`, callers `{ "x" }`, type words like `func`/`file("p")`, scope `project("p")`.',
  '',
  'time:',
  '     request took=13.853ms statements=29 summed=16.506ms',
  'slowest:',
  '     slow %30 took=2.008ms for=%1 step=materialise layer_populate #8362906ea39e5880',
  '     slow %22 took=1.950ms for=%1 step=materialise layer_populate #8362906ea39e5880',
  '',
  'legend:',
  '     op    core                 a core: the required statements of one top-level statement, read together, joined by their conditions (lines=)',
  "     op    operand              a source of a statement: a label's value, a materialised layer, or every row",
  "     op    populate             one SQL statement of a layer's populate transaction",
  '     op    read                 a read: named Rk, a read the placement planned; named Sk, a stage read the placement planned for a core read in stages; named %n, one SQL statement the engine issued',
  "     op    request              the request's wall time, and what its statements took summed (they may overlap)",
  '     op    slow                 one of the SQL statements that took longest',
  '     op    statement            a statement of the query, numbered in pre-order: its own words, the line they start on, its row type',
  '     field context              the record of its block: what the context lines of the blocks around it hold for it',
  '     field in                   the statement whose braces hold it; top when none does',
  '     field own                  the terms it wrote itself',
  '     field relates              its relationship to the statement it is in',
  '     field role                 its role, required or optional, and for a required statement why it is required (why=)',
  '     role  required             it must have rows for its parent to keep a row: it names a start, is written with some, or lies between two that do',
  '     key   all=                 the budget of a core nothing names a start of: the most rows its driver and each walk from it read',
  "     key   depth=               how many levels down tests nest: a test's level; under budgets:, the most one read may nest; on a stop, how deep a read would nest",
  '     key   edge=                on a condition, the relationship words its test admits; under limits:, the edge cap per symbol (0: none)',
  '     key   extent=              the budget of an extent walk and of each drive from a walk into the tables, in rows',
  '     key   for=                 the statement it was issued for',
  "     key   keeps=               under limits:, the most rows a statement's read keeps (10 × the read cap; a probe's, 10 × the probe cap); a read past it with every symbol found has not read every instance of them, a lower bound of rows",
  '     key   line=                the line of the query it is written on, as numbered under query:',
  '     key   probe=               the probe cap, in symbols: a probe resolves a statement of at most this many symbols whose rows fit 10 × this',
  "     key   read=                the read cap, in symbols: every read that keeps a statement's rows (its own read, a compiled core's, a derive's) keeps the rows of at most this many symbols, every row of each, within keeps= rows; past the cap in symbols it is cut, past keeps= with every symbol found not every instance of them is read (a derive, which counts its symbols over rows read to keeps=, is cut)",
  '     key   source=              where its rows come from',
  '     key   source=materialised  the rows a source materialised into an ephemeral layer',
  '     key   statements=          how many SQL statements',
  '     key   step=                the step it was issued in',
  "     key   step=materialise     making the statement's ephemeral layers",
  '     key   summed=              what they took summed',
  '     key   symbols=             how many symbols; under limits:, the symbol cap per statement: the answer shows at most this many symbols of each statement and reads its edges among them (0: none)',
  '     key   target=              the budget of a walk from a target, in references',
  '     key   tests=               how many tests: under budgets:, the most one read may hold; on a stop, how many a read would hold',
  '     key   text=                the source as written',
  '     key   took=                how long it took',
  '     key   why=                 why it is so: one of the words written after why=',
  '     key   why=start            it names where to start: a name, a glob, or a source that is not all',
  '     word  cached_read          a read through the result cache',
  "     word  layer_populate       a statement of a layer's populate transaction",
  '     word  miss                 the database answered it',
  '     word  nolimit              no limit: it returns what it asks for',
  '     word  none                 nothing: no statement, no term, no relationship, no walk counted',
  '     word  plain                the plain branch: no layer',
  "     word  top                  at the top level: in no statement's braces",
  '',
].join('\n');

/** Mock `/query`; returns the explain requests made, in order. */
async function mockQuery(page: Page): Promise<Request[]> {
  const explained: Request[] = [];
  await page.route('**/query**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postData() ?? '';
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (url.searchParams.get('format') === 'explain') {
      explained.push(request);
      const sections = url.searchParams.get('sections');
      // The IR is computed without running the query: a query that would
      // fail is answered 200 with its IR; all of it runs it and fails.
      if (body === FAILING) {
        await route.fulfill(
          sections === 'all'
            ? { status: 400, contentType: 'text/plain', headers, body: FAILED_ALL }
            : { status: 200, contentType: 'text/plain', headers, body: FAILED_IR },
        );
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/plain',
        headers,
        body: sections === 'all' ? ALL : IR,
      });
      return;
    }
    if (body === FAILING) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        headers,
        body: JSON.stringify({ message: "loc: no file matching 'nonexistent_file.c' found in index" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers,
      body: JSON.stringify(
        skeletonFromFixture({ nodes: [{ id: '1', label: 'kfree', symbol_instances: [] }] }),
      ),
    });
  });
  return explained;
}

async function openIrTab(page: Page) {
  await page.locator('.flexlayout__tab_button', { hasText: /^IR$/ }).click();
}

async function run(page: Page, query: string) {
  await page.locator('.monaco-editor').first().click();
  await setEditorQuery(page, query);
  await submitQuery(page);
}

test('before any run the IR tab says to run a query', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await openIrTab(page);
  await expect(page.getByText('Run a query to see its IR.')).toBeVisible();
  expect(explained).toHaveLength(0);
});

test('opening the IR tab after a run shows the IR alone', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);

  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('== IR ==');
  await expect(view).toContainText('core %1');
  await expect(view).not.toContainText('== execution ==');
  await expect(view).not.toContainText('legend:');
  await expect(view).not.toContainText('it names where to start');
  await expect(page.locator('#ir-sections option:checked')).toHaveText('IR');

  expect(explained).toHaveLength(1);
  const url = new URL(explained[0].url());
  expect(url.searchParams.get('format')).toBe('explain');
  expect(url.searchParams.get('sections')).toBe('ir');
  expect(url.searchParams.get('legend')).toBe('true');
  expect(url.searchParams.get('detail')).toBe('skeleton');
  expect(explained[0].postData()).toBe(GOOD);
});

test('switching Detail to IR and execution asks again with sections=all', async ({ page }) => {
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);
  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('== IR ==');

  const again = page.waitForRequest((r) => r.url().includes('sections=all'));
  await page.locator('#ir-sections').selectOption({ label: 'IR and execution' });
  await again;
  await expect(view).toContainText('askl explain');
  await expect(view).toContainText('== execution ==');
  await expect(view).not.toContainText('legend:');

  expect(explained.map((r) => new URL(r.url()).searchParams.get('sections'))).toEqual([
    'ir',
    'all',
  ]);
  expect(explained.map((r) => new URL(r.url()).searchParams.get('legend'))).toEqual(['true', 'true']);
});

test('hovering why=start shows its sentence from the legend', async ({ page }) => {
  await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);
  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('why=start');

  // The key is a token of its own; its word follows it on the same line.
  const key = view.locator('.view-line span span', { hasText: /^why=$/ }).first();
  const box = await key.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width + 8, box!.y + box!.height / 2);

  const hover = page.locator('.monaco-hover:visible');
  await expect(hover).toContainText('it names where to start: a name, a glob, or a source that is not all');
  await expect(hover).toContainText('why it is so');
});

test('a failed run shows its IR, and under IR and execution the IR then the error', async ({
  page,
}) => {
  // The editor draws only the lines in view: a tall window draws the whole
  // explanation, its IR and its error.
  await page.setViewportSize({ width: 1280, height: 1600 });
  const explained = await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);
  await run(page, FAILING);

  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('source=materialised');
  await expect(view).not.toContainText('error:');
  await expect(view.locator('pre.text-red-600')).toHaveCount(0);

  await page.locator('#ir-sections').selectOption({ label: 'IR and execution' });
  await expect(view).toContainText('error:');
  await expect(view).not.toContainText('legend:');
  // The editor draws spaces as non-breaking ones.
  const text = ((await view.textContent()) ?? '').replaceAll('\u00a0', ' ');
  expect(text.indexOf('== IR ==')).toBeGreaterThanOrEqual(0);
  expect(text.indexOf('== IR ==')).toBeLessThan(text.indexOf('error:'));
  await expect(view.locator('pre.text-red-600')).toHaveCount(0);

  expect(explained.map((r) => [r.postData(), new URL(r.url()).searchParams.get('sections')])).toEqual([
    [FAILING, 'ir'],
    [FAILING, 'all'],
  ]);
});

test('running the same text again asks again and shows the new answer', async ({ page }) => {
  const explained = await mockQuery(page);
  // A route added later is asked first: the explain request answers with the
  // number of the answer, as an engine whose index changed between the runs
  // would answer differently.
  let answers = 0;
  await page.route('**/query**', async (route) => {
    const request = route.request();
    if (new URL(request.url()).searchParams.get('format') !== 'explain') {
      await route.fallback();
      return;
    }
    answers += 1;
    explained.push(request);
    await route.fulfill({
      status: 200,
      contentType: 'text/plain',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: IR.replace('core %1', `core %1 answer=${answers}`),
    });
  });
  await loadApp(page);
  await run(page, GOOD);
  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('answer=1');

  await run(page, GOOD);
  await expect(view).toContainText('answer=2');
  expect(explained.map((r) => r.postData())).toEqual([GOOD, GOOD]);
});

// On a phone the meaning of a token is a tap away: a tap on a token opens
// the same hover the mouse shows, a second tap or a tap elsewhere closes it.
test.describe('at phone width, by touch', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  /** The IR of GOOD in the IR tab, and the span of the word `start` of why=start. */
  async function openIr(page: Page) {
    await mockQuery(page);
    await loadApp(page);
    await run(page, GOOD);
    // At phone width every pane is a tab of the one tab set; the IR tab is
    // in the strip's overflow menu when the strip is full.
    const irButton = page.locator('.flexlayout__tab_button', { hasText: /^IR$/ });
    if (await irButton.isVisible()) {
      await irButton.click();
    } else {
      await page.locator('.flexlayout__tab_button_overflow').click();
      await page.locator('.flexlayout__popup_menu_item', { hasText: /^IR$/ }).click();
    }
    const view = page.getByTestId('ir-view');
    await expect(view).toContainText('why=start');
    return view;
  }

  async function tapOn(page: Page, locator: ReturnType<Page['locator']>) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
  }

  test('a tap on a token shows its meaning inside the viewport; a second tap closes it', async ({ page }) => {
    const view = await openIr(page);
    const start = view.locator('.view-line span span', { hasText: /^start$/ }).first();
    const hover = page.locator('.monaco-hover:visible');

    await tapOn(page, start);
    await expect(hover).toContainText('it names where to start: a name, a glob, or a source that is not all');
    await expect(hover).toContainText('why it is so');
    await expect(hover).toBeInViewport({ ratio: 1 });
    const box = await hover.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    if (process.env.F3_SCREENSHOT) {
      // After the hover's fade-in.
      await page.waitForTimeout(500);
      await page.screenshot({ path: process.env.F3_SCREENSHOT });
    }

    await tapOn(page, start);
    await expect(hover).toHaveCount(0);
  });

  test('a tap elsewhere closes the meaning; a tap on another token shows its own', async ({ page }) => {
    const view = await openIr(page);
    const hover = page.locator('.monaco-hover:visible');

    await tapOn(page, view.locator('.view-line span span', { hasText: /^start$/ }).first());
    await expect(hover).toContainText('it names where to start');

    // The query's own words have no meaning: a tap there closes it.
    await tapOn(page, view.locator('.view-line span span', { hasText: /kfree/ }).first());
    await expect(hover).toHaveCount(0);

    // `top` ends the span of its line (`     in       top`).
    const inTop = await view.locator('.view-line span span', { hasText: /in\s+top$/ }).first().boundingBox();
    await page.touchscreen.tap(inTop!.x + inTop!.width - 8, inTop!.y + inTop!.height / 2);
    await expect(hover).toContainText("at the top level: in no statement's braces");

    // Outside the editor: the Detail label above it.
    await tapOn(page, page.locator('label[for="ir-sections"]'));
    await expect(hover).toHaveCount(0);
  });
});

test('Enter shows the meaning of the token at the cursor', async ({ page }) => {
  await mockQuery(page);
  await loadApp(page);
  await run(page, GOOD);
  await openIrTab(page);
  const view = page.getByTestId('ir-view');
  await expect(view).toContainText('why=start');

  const start = view.locator('.view-line span span', { hasText: /^start$/ }).first();
  await start.click();
  await page.mouse.move(0, 0);
  const hover = page.locator('.monaco-hover:visible');
  await page.keyboard.press('Escape');
  await expect(hover).toHaveCount(0);

  await page.keyboard.press('Enter');
  await expect(hover).toContainText('it names where to start: a name, a glob, or a source that is not all');
  await page.keyboard.press('Escape');
  await expect(hover).toHaveCount(0);
});
