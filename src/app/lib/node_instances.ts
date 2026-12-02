/**
 * The instance list of a NODE.
 *
 * A node covers one symbol, or several after same-name merging
 * (`mergeSameNameNodes`): a function defined in one project and declared in
 * the headers another project was built against is two symbols and one node.
 * The instances endpoint answers for one symbol, so a node's list is the
 * lists of its symbols one after another, and ONE CURSOR WALKS ALL OF THEM:
 * the hover has one list and one "Load more".
 *
 * A load goes on to the next symbol while the current one has no more pages,
 * so that a symbol with a single declaration does not stand in front of the
 * one that holds the definition. It asks for at most
 * `MAX_SYMBOLS_PER_LOAD` symbols; a name shared by hundreds of symbols is
 * paged like any long list.
 */

/** One page of one symbol's instances, as the instances endpoint answers. */
export type SymbolInstancesPage<R> = {
  rows: R[];
  /** Cursor for this symbol's next page; null when it has no more. */
  next: string | null;
  /** The symbol's exact instance count. */
  total: number;
};

/** One page of a node's instance list. */
export type NodeInstancesPage<R> = {
  rows: R[];
  /** Cursor for `pageNodeInstances`; null when every symbol is listed. */
  next: string | null;
  /**
   * Instances of the symbols asked so far: exact for those, and the node's
   * whole count once `next` is null.
   */
  total: number;
};

/** How many symbols one load asks for at most. */
export const MAX_SYMBOLS_PER_LOAD = 8;

/**
 * Where a node's list stands: the symbol to ask next, that symbol's own
 * cursor, and the instance count of the symbols before it.
 */
type Cursor = { symbol: number; after: string | null; before: number };

function decode(cursor: string | null): Cursor {
  if (cursor === null) return { symbol: 0, after: null, before: 0 };
  return JSON.parse(cursor) as Cursor;
}

/**
 * How many of a node's symbols the list has not reached yet, given the
 * cursor of its next page. The symbol the cursor stands in is being listed.
 */
export function symbolsNotYetListed(symbolIds: string[], next: string | null): number {
  if (next === null) return 0;
  const at = decode(next);
  const reached = at.after === null ? at.symbol : at.symbol + 1;
  return Math.max(0, symbolIds.length - reached);
}

/**
 * One page of the instance list of the node that covers `symbolIds`, from
 * `cursor` (null for the first page). `fetchOne` asks the instances endpoint
 * for one symbol's page.
 */
export async function pageNodeInstances<R>(
  symbolIds: string[],
  cursor: string | null,
  fetchOne: (symbolId: string, after: string | null) => Promise<SymbolInstancesPage<R>>,
): Promise<NodeInstancesPage<R>> {
  let { symbol, after, before } = decode(cursor);
  const rows: R[] = [];
  for (let asked = 0; symbol < symbolIds.length; asked += 1) {
    if (asked === MAX_SYMBOLS_PER_LOAD) {
      return { rows, next: JSON.stringify({ symbol, after, before }), total: before };
    }
    const page = await fetchOne(symbolIds[symbol], after);
    rows.push(...page.rows);
    if (page.next !== null) {
      const next: Cursor = { symbol, after: page.next, before };
      return { rows, next: JSON.stringify(next), total: before + page.total };
    }
    before += page.total;
    symbol += 1;
    after = null;
  }
  return { rows, next: null, total: before };
}
