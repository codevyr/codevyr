import { describe, it, expect } from 'vitest';
import { Actions, DockLocation, Model, TabNode, TabSetNode, type IJsonModel } from 'flexlayout-react';
import {
  NARROW_MAX_WIDTH,
  layoutKindFor,
  toNarrow,
  toWide,
  narrowTabsetId,
  showTab,
  showAnswer,
} from './narrow_layout';

// The page's arrangement in miniature: an explorer, the editor, a set of
// answer tabs, and the code tabs, side by side and stacked.
const wideJson: IJsonModel = {
  global: { tabEnableDrag: true },
  borders: [],
  layout: {
    type: 'row',
    children: [
      { type: 'tabset', id: 'explorer-set', weight: 20, enableDeleteWhenEmpty: false,
        children: [{ type: 'tab', id: 'explorer', name: 'Explorer' }] },
      { type: 'row', weight: 40, children: [
        { type: 'tabset', id: 'query-set', weight: 50, children: [{ type: 'tab', id: 'query', name: 'Query' }] },
        { type: 'tabset', id: 'info-set', weight: 50, selected: 1, children: [
          { type: 'tab', id: 'graph', name: 'Graph' },
          { type: 'tab', id: 'problems', name: 'Problems' },
          { type: 'tab', id: 'report', name: 'Report' },
        ] },
      ] },
      { type: 'tabset', id: 'code-set', weight: 40, enableDeleteWhenEmpty: false,
        children: [{ type: 'tab', id: 'code-placeholder', name: 'Code' }] },
    ],
  },
};

const ANCHOR = 'query';
const homeOfNew = (tab: TabNode) => (tab.getId() === 'report' ? 'info-set' : 'code-set');

const tabsets = (model: Model): TabSetNode[] => {
  const sets: TabSetNode[] = [];
  model.visitNodes((node) => { if (node instanceof TabSetNode) sets.push(node); });
  return sets;
};
// The arrangement, without which set is active: that follows the tab the
// user looked at last, not the arrangement.
const arrangement = (model: Model) =>
  JSON.stringify(model.toJson(), (key, value) => (key === 'active' ? undefined : value));
const tabIds = (set: TabSetNode) => set.getChildren().map((c) => c.getId());
const selectedId = (model: Model, tabsetId: string) =>
  (model.getNodeById(tabsetId) as TabSetNode).getSelectedNode()?.getId();

describe('which layout a width gets', () => {
  it('is narrow below the breakpoint and wide from it on', () => {
    expect(layoutKindFor(390)).toBe('narrow');
    expect(layoutKindFor(NARROW_MAX_WIDTH - 1)).toBe('narrow');
    expect(layoutKindFor(NARROW_MAX_WIDTH)).toBe('wide');
    expect(layoutKindFor(1280)).toBe('wide');
  });
});

describe('the narrow layout', () => {
  it('is one tab set, shown alone, with every tab in reading order and the editor selected', () => {
    const model = Model.fromJson(wideJson);
    toNarrow(model, ANCHOR);
    const shown = model.getMaximizedTabset();
    expect(shown?.getId()).toBe('query-set');
    expect(narrowTabsetId(model, ANCHOR)).toBe('query-set');
    expect(tabIds(shown!)).toEqual(['explorer', 'query', 'graph', 'problems', 'report', 'code-placeholder']);
    expect(tabsets(model).filter((s) => s.getChildren().length > 0)).toHaveLength(1);
    expect(selectedId(model, 'query-set')).toBe('query');
  });

  it('keeps the tab the user looked at when the width shrinks mid-session', () => {
    const model = Model.fromJson(wideJson);
    model.doAction(Actions.selectTab('report'));
    toNarrow(model, ANCHOR);
    expect(selectedId(model, 'query-set')).toBe('report');
  });

  it('cannot be split: no dragging and no restore button while narrow', () => {
    const model = Model.fromJson(wideJson);
    toNarrow(model, ANCHOR);
    const tab = model.getNodeById('graph') as TabNode;
    expect(tab.isEnableDrag()).toBe(false);
    expect((model.getNodeById('query-set') as TabSetNode).isEnableMaximize()).toBe(false);
  });
});

describe('the wide layout kept while narrow', () => {
  it('comes back exactly as it was: narrow never overwrites it', () => {
    const model = Model.fromJson(wideJson);
    model.doAction(Actions.selectTab('problems'));
    const before = JSON.stringify(model.toJson());
    const saved = toNarrow(model, ANCHOR);
    toWide(model, saved, homeOfNew);
    expect(JSON.stringify(model.toJson())).toBe(before);
  });

  it('survives a second round trip', () => {
    const model = Model.fromJson(wideJson);
    const before = arrangement(model);
    toWide(model, toNarrow(model, ANCHOR), homeOfNew);
    toWide(model, toNarrow(model, ANCHOR), homeOfNew);
    expect(arrangement(model)).toBe(before);
  });

  it('keeps the tab looked at across narrow, wide and narrow again', () => {
    const model = Model.fromJson(wideJson);
    const saved = toNarrow(model, ANCHOR);
    model.doAction(Actions.selectTab('graph'));
    toWide(model, saved, homeOfNew);
    expect(model.getActiveTabset()?.getId()).toBe('info-set');
    toNarrow(model, ANCHOR);
    expect(selectedId(model, 'query-set')).toBe('graph');
  });

  it('takes the tabs opened and closed while narrow, and shows the tab last looked at', () => {
    const model = Model.fromJson(wideJson);
    const saved = toNarrow(model, ANCHOR);
    model.doAction(Actions.deleteTab('report'));
    model.doAction(Actions.addNode(
      { type: 'tab', id: 'code-tab-1', name: 'a.c' },
      narrowTabsetId(model, ANCHOR), DockLocation.CENTER, -1, true,
    ));
    toWide(model, saved, homeOfNew);
    expect(model.getMaximizedTabset()).toBeUndefined();
    expect(tabIds(model.getNodeById('info-set') as TabSetNode)).toEqual(['graph', 'problems']);
    expect(tabIds(model.getNodeById('code-set') as TabSetNode)).toEqual(['code-placeholder', 'code-tab-1']);
    expect(tabIds(model.getNodeById('query-set') as TabSetNode)).toEqual(['query']);
    expect(selectedId(model, 'code-set')).toBe('code-tab-1');
    expect(selectedId(model, 'info-set')).toBe('problems');
    expect((model.getNodeById('graph') as TabNode).isEnableDrag()).toBe(true);
  });
});

describe('showing a pane', () => {
  it('selects a tab hidden behind another and leaves a shown one alone', () => {
    const model = Model.fromJson(wideJson);
    toNarrow(model, ANCHOR);
    showTab(model, 'explorer');
    expect(selectedId(model, 'query-set')).toBe('explorer');
  });

  it('is a no-op in the wide layout where the pane is already shown', () => {
    const model = Model.fromJson(wideJson);
    const before = JSON.stringify(model.toJson());
    showTab(model, 'explorer');
    showTab(model, 'query');
    expect(JSON.stringify(model.toJson())).toBe(before);
  });
});

describe('an answer that arrives', () => {
  it('is shown when the editor that asked hides it (narrow)', () => {
    const model = Model.fromJson(wideJson);
    toNarrow(model, ANCHOR);
    showAnswer(model, 'query', 'graph');
    expect(selectedId(model, 'query-set')).toBe('graph');
  });

  it('does not move the narrow tab set away from a tab the user chose', () => {
    const model = Model.fromJson(wideJson);
    toNarrow(model, ANCHOR);
    model.doAction(Actions.selectTab('report'));
    showAnswer(model, 'query', 'graph');
    expect(selectedId(model, 'query-set')).toBe('report');
  });

  it('changes nothing in the wide layout, where the graph sits beside the editor', () => {
    const model = Model.fromJson(wideJson);
    model.doAction(Actions.selectTab('report'));
    const before = JSON.stringify(model.toJson());
    showAnswer(model, 'query', 'graph');
    expect(JSON.stringify(model.toJson())).toBe(before);
  });
});
