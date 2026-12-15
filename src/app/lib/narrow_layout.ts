import { Actions, DockLocation, Model, TabNode, TabSetNode } from 'flexlayout-react';

/**
 * A screen narrower than this gets the narrow layout: every pane is a tab of
 * one tab set that fills the screen. Tailwind's `md` breakpoint, the
 * conventional line between a phone and a tablet or a window.
 */
export const NARROW_MAX_WIDTH = 768;

export type LayoutKind = 'wide' | 'narrow';

export function layoutKindFor(width: number): LayoutKind {
  return width < NARROW_MAX_WIDTH ? 'narrow' : 'wide';
}

type Home = { tabsetId: string; index: number };

/**
 * The wide arrangement as it was when the screen became narrow. The wide
 * tab sets themselves stay in the model, empty, behind the narrow one, so
 * their places and sizes are kept; this holds what moved out of them.
 * The layout is not persisted anywhere else (only the query text is): this
 * record, in memory, is the one stored wide layout, and the narrow layout
 * never writes it.
 */
export type WideArrangement = {
  homes: Map<string, Home>;
  selected: Map<string, string>;
  maximizedTabsetId: string | undefined;
  /** Each tab set's own `enableDeleteWhenEmpty` / `enableMaximize` (undefined: inherited). */
  tabsetAttributes: Map<string, { enableDeleteWhenEmpty: unknown; enableMaximize: unknown }>;
  global: { tabEnableDrag: unknown; tabSetEnableDrag: unknown };
};

function tabsetsOf(model: Model): TabSetNode[] {
  const sets: TabSetNode[] = [];
  model.visitNodes((node) => {
    if (node instanceof TabSetNode) sets.push(node);
  });
  return sets;
}

/** The narrow tab set: the one that holds the editor (the anchor tab). */
export function narrowTabsetId(model: Model, anchorTabId: string): string {
  const anchor = model.getNodeById(anchorTabId);
  const parent = anchor?.getParent();
  if (!parent) throw new Error(`the layout has no tab '${anchorTabId}'`);
  return parent.getId();
}

/**
 * Wide → narrow: every tab moves, in the wide layout's reading order, into
 * the anchor's tab set, which is shown alone (maximized) and cannot be split
 * (no dragging, no restore button). The tab the user looked at stays
 * selected; with none yet, the anchor (the editor) is.
 */
export function toNarrow(model: Model, anchorTabId: string): WideArrangement {
  const sets = tabsetsOf(model);
  const homes = new Map<string, Home>();
  const selected = new Map<string, string>();
  const tabsetAttributes: WideArrangement['tabsetAttributes'] = new Map();
  const order: string[] = [];
  for (const set of sets) {
    set.getChildren().forEach((tab, index) => {
      homes.set(tab.getId(), { tabsetId: set.getId(), index });
      order.push(tab.getId());
    });
    const shown = set.getSelectedNode();
    if (shown) selected.set(set.getId(), shown.getId());
    const own = set.toJson();
    tabsetAttributes.set(set.getId(), {
      enableDeleteWhenEmpty: own.enableDeleteWhenEmpty,
      enableMaximize: own.enableMaximize,
    });
  }
  const active = model.getActiveTabset();
  const saved: WideArrangement = {
    homes,
    selected,
    maximizedTabsetId: model.getMaximizedTabset()?.getId(),
    tabsetAttributes,
    global: {
      tabEnableDrag: model.getAttribute('tabEnableDrag'),
      tabSetEnableDrag: model.getAttribute('tabSetEnableDrag'),
    },
  };
  const lookedAt = active?.getSelectedNode()?.getId() ?? anchorTabId;

  // The emptied wide tab sets are kept, so the wide layout can come back.
  for (const set of sets) {
    model.doAction(Actions.updateNodeAttributes(set.getId(), { enableDeleteWhenEmpty: false }));
  }
  const target = narrowTabsetId(model, anchorTabId);
  order.forEach((tabId, index) => {
    model.doAction(Actions.moveNode(tabId, target, DockLocation.CENTER, index, false));
  });
  model.doAction(Actions.updateModelAttributes({ tabEnableDrag: false, tabSetEnableDrag: false }));
  model.doAction(Actions.updateNodeAttributes(target, { enableMaximize: false }));
  if (model.getMaximizedTabset()?.getId() !== target) {
    model.doAction(Actions.maximizeToggle(target));
  }
  model.doAction(Actions.selectTab(lookedAt));
  return saved;
}

/**
 * Narrow → wide: the kept wide arrangement comes back. Each tab returns to
 * its home; a tab opened while narrow goes where the wide layout opens it
 * (`homeOfNew`); a tab closed while narrow stays closed. The tab the user
 * looked at last is the selected tab of its set, and that set is active.
 */
export function toWide(
  model: Model,
  saved: WideArrangement,
  homeOfNew: (tab: TabNode) => string,
): void {
  const narrow = model.getMaximizedTabset();
  const lookedAt = narrow?.getSelectedNode()?.getId();
  const tabs: TabNode[] = [];
  model.visitNodes((node) => {
    if (node instanceof TabNode) tabs.push(node);
  });

  if (narrow && narrow.getId() !== saved.maximizedTabsetId) {
    model.doAction(Actions.maximizeToggle(narrow.getId()));
  }
  // Known tabs first, by their old index, so every index is in range; new
  // tabs after them, at the end of their set.
  const known = tabs
    .filter((tab) => saved.homes.has(tab.getId()))
    .sort((a, b) => saved.homes.get(a.getId())!.index - saved.homes.get(b.getId())!.index);
  for (const tab of known) {
    const home = saved.homes.get(tab.getId())!;
    model.doAction(Actions.moveNode(tab.getId(), home.tabsetId, DockLocation.CENTER, home.index, false));
  }
  for (const tab of tabs.filter((t) => !saved.homes.has(t.getId()))) {
    model.doAction(Actions.moveNode(tab.getId(), homeOfNew(tab), DockLocation.CENTER, -1, false));
  }

  for (const [tabsetId, tabId] of Array.from(saved.selected)) {
    if (model.getNodeById(tabId)?.getParent()?.getId() === tabsetId) {
      model.doAction(Actions.selectTab(tabId));
    }
  }
  // Selecting it also makes its set the active one, so the tab looked at
  // survives a round trip to wide and back.
  if (lookedAt) model.doAction(Actions.selectTab(lookedAt));

  model.doAction(Actions.updateModelAttributes(saved.global));
  for (const [tabsetId, attributes] of Array.from(saved.tabsetAttributes)) {
    if (model.getNodeById(tabsetId)) {
      model.doAction(Actions.updateNodeAttributes(tabsetId, attributes));
    }
  }
}

/** Bring a pane forward when another tab of its set hides it. */
export function showTab(model: Model, tabId: string): void {
  const tab = model.getNodeById(tabId);
  if (tab instanceof TabNode && !tab.isSelected()) {
    model.doAction(Actions.selectTab(tabId));
  }
}

/**
 * An answer never stays hidden behind the editor that asked for it: when
 * the editor is the selected tab of the set that also holds the answer's
 * tab (the narrow layout), the answer's tab is selected. In the wide layout
 * the answer sits beside the editor and nothing moves.
 */
export function showAnswer(model: Model, editorTabId: string, answerTabId: string): void {
  const editor = model.getNodeById(editorTabId);
  const answer = model.getNodeById(answerTabId);
  if (!(editor instanceof TabNode) || !(answer instanceof TabNode)) return;
  if (editor.getParent() === answer.getParent() && editor.isSelected()) {
    model.doAction(Actions.selectTab(answerTabId));
  }
}
