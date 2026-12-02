import { describe, expect, it } from 'vitest';
import {
  MAX_SYMBOLS_PER_LOAD,
  pageNodeInstances,
  symbolsNotYetListed,
  type SymbolInstancesPage,
} from './node_instances';

type Row = { id: string; instance_type: string };

/** A server that answers from a table of pages: `symbol` -> `after` -> page. */
function server(pages: Record<string, Record<string, SymbolInstancesPage<Row>>>) {
  const asked: string[] = [];
  const fetchOne = async (symbol: string, after: string | null) => {
    asked.push(`${symbol}@${after ?? ''}`);
    const page = pages[symbol]?.[after ?? ''];
    if (!page) throw new Error(`no page for ${symbol}@${after ?? ''}`);
    return page;
  };
  return { asked, fetchOne };
}

const row = (id: string, instance_type: string): Row => ({ id, instance_type });

describe('pageNodeInstances', () => {
  // The report: `"drm_gem_prime_import"` with no project finds the kernel's
  // function (definition, doc, two declarations) and the declaration another
  // project sees in the distribution's headers. The two symbols merge into
  // one node by name, and the hover listed the first symbol only: one
  // declaration, "1 of 1 shown", no definition and nothing to load.
  it('lists the instances of every symbol a merged node covers', async () => {
    const { fetchOne, asked } = server({
      headers: { '': { rows: [row('h1', 'declaration')], next: null, total: 1 } },
      kernel: {
        '': {
          rows: [
            row('k1', 'declaration'),
            row('k2', 'documentation'),
            row('k3', 'definition'),
            row('k4', 'declaration'),
          ],
          next: null,
          total: 4,
        },
      },
    });
    const page = await pageNodeInstances(['headers', 'kernel'], null, fetchOne);
    expect(page.rows.map((r) => r.id)).toEqual(['h1', 'k1', 'k2', 'k3', 'k4']);
    expect(page.rows.some((r) => r.instance_type === 'definition')).toBe(true);
    expect(page.next).toBeNull();
    expect(page.total).toBe(5);
    expect(asked).toEqual(['headers@', 'kernel@']);
  });

  it('asks once for a node of one symbol, as before', async () => {
    const { fetchOne, asked } = server({
      only: { '': { rows: [row('a', 'definition')], next: '17', total: 40 } },
    });
    const page = await pageNodeInstances(['only'], null, fetchOne);
    expect(page.rows.map((r) => r.id)).toEqual(['a']);
    expect(page.total).toBe(40);
    expect(asked).toEqual(['only@']);
    expect(page.next).not.toBeNull();
    expect(symbolsNotYetListed(['only'], page.next)).toBe(0);
  });

  it('stops at a symbol that has more pages, and goes on from there', async () => {
    const { fetchOne, asked } = server({
      a: {
        '': { rows: [row('a1', 'definition')], next: '5', total: 2 },
        '5': { rows: [row('a2', 'declaration')], next: null, total: 2 },
      },
      b: { '': { rows: [row('b1', 'definition')], next: null, total: 1 } },
    });
    const first = await pageNodeInstances(['a', 'b'], null, fetchOne);
    expect(first.rows.map((r) => r.id)).toEqual(['a1']);
    expect(first.next).not.toBeNull();
    // `b` has not been asked: what is known is `a`'s count.
    expect(first.total).toBe(2);
    expect(symbolsNotYetListed(['a', 'b'], first.next)).toBe(1);

    const second = await pageNodeInstances(['a', 'b'], first.next, fetchOne);
    expect(second.rows.map((r) => r.id)).toEqual(['a2', 'b1']);
    expect(second.next).toBeNull();
    expect(second.total).toBe(3);
    expect(asked).toEqual(['a@', 'a@5', 'b@']);
  });

  it('asks for a bounded number of symbols per load', async () => {
    const ids = Array.from({ length: MAX_SYMBOLS_PER_LOAD + 3 }, (_, i) => `s${i}`);
    const pages: Record<string, Record<string, SymbolInstancesPage<Row>>> = {};
    for (const id of ids) pages[id] = { '': { rows: [row(id, 'definition')], next: null, total: 1 } };
    const { fetchOne, asked } = server(pages);

    const first = await pageNodeInstances(ids, null, fetchOne);
    expect(asked.length).toBe(MAX_SYMBOLS_PER_LOAD);
    expect(first.rows.length).toBe(MAX_SYMBOLS_PER_LOAD);
    expect(first.next).not.toBeNull();
    expect(symbolsNotYetListed(ids, first.next)).toBe(3);

    const second = await pageNodeInstances(ids, first.next, fetchOne);
    expect(second.rows.map((r) => r.id)).toEqual(ids.slice(MAX_SYMBOLS_PER_LOAD));
    expect(second.next).toBeNull();
    expect(second.total).toBe(ids.length);
    expect(symbolsNotYetListed(ids, second.next)).toBe(0);
  });
});
