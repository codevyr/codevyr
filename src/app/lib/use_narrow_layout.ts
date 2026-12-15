import { useCallback, useEffect, useRef } from 'react';
import type { Model, TabNode } from 'flexlayout-react';
import { layoutKindFor, narrowTabsetId, toNarrow, toWide, type WideArrangement } from './narrow_layout';

/**
 * The layout follows the width: below `NARROW_MAX_WIDTH` every pane is a tab
 * of the editor's tab set, shown alone; from it on, the wide layout. The
 * model is changed in place (tabs move, they are not rebuilt), so every
 * pane keeps its state when the width crosses the line.
 *
 * `tabsetFor` names where a tab the wide layout opens in `wideTabsetId`
 * opens now: there in the wide layout, the one tab set in the narrow one.
 * `homeOfNew` (a stable function) places, on the way back to wide, a tab
 * opened while narrow.
 */
export function useNarrowLayout(
  model: Model,
  anchorTabId: string,
  homeOfNew: (tab: TabNode) => string,
) {
  const savedRef = useRef<WideArrangement | null>(null);

  useEffect(() => {
    const follow = () => {
      const kind = layoutKindFor(window.innerWidth);
      if (kind === 'narrow' && savedRef.current === null) {
        savedRef.current = toNarrow(model, anchorTabId);
      } else if (kind === 'wide' && savedRef.current !== null) {
        const saved = savedRef.current;
        savedRef.current = null;
        toWide(model, saved, homeOfNew);
      }
    };
    follow();
    window.addEventListener('resize', follow);
    return () => window.removeEventListener('resize', follow);
  }, [model, anchorTabId, homeOfNew]);

  const tabsetFor = useCallback(
    (wideTabsetId: string) => (savedRef.current === null ? wideTabsetId : narrowTabsetId(model, anchorTabId)),
    [model, anchorTabId],
  );

  return { tabsetFor };
}
