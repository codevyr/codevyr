'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Layout, Model, TabNode, type IJsonModel, Actions, DockLocation } from 'flexlayout-react';
import 'flexlayout-react/style/light.css';
import { EditorComponent, EditorHandle } from './editor';
import { Graph, GraphObject, Node, Edge } from './graph';
import { CodeViewer, CodeFocus } from './code_viewer';
import { GraphViewer, type GraphViewerHandle } from './graph_viewer';
import { Problems, Problem } from './problems';
import { MarkdownReport } from './markdown_report';
import { IrView } from './ir_view';
import { getLineColumnFromOffset } from './lib/offsets';
import { UnifiedToolbar, type ShareStatus } from './unified_toolbar';
import { buildShareUrl, getQueryFromHash } from './lib/query_share';
import { resolveInitialQuery } from './lib/initial_query';
import { FileExplorer } from './file_explorer';
import { useFileTreeCache } from './lib/file_tree_cache';
import { revealFile } from './lib/navigation';
import { useCodeTabs } from './lib/use_code_tabs';
import { copyToClipboard } from './lib/clipboard';
import { saveQueryToFile, openQueryFromFile } from './lib/file_io';
import { useInteractionMode, type InteractionMode } from './lib/use_interaction_mode';
import { NO_RUN, nextRun, type QueryRun } from './lib/query_run';
import type { AnswerSign } from './lib/answer_sign';
import { showAnswer, showTab } from './lib/narrow_layout';
import { useNarrowLayout } from './lib/use_narrow_layout';
import { keepKeysInTextFields } from './lib/text_field';
import { pageCommandKeys } from './lib/page_commands';


const CODE_TABSET_ID = "code-tabset";
const INFO_TABSET_ID = "info-tabset";
const CODE_PLACEHOLDER_TAB_ID = "code-placeholder";
const PROBLEMS_TAB_ID = "problems-tab";
const REPORT_TAB_ID = "markdown-report";
const QUERY_TAB_ID = "query-editor";
const GRAPH_TAB_ID = "graph-viewer";
const EXPLORER_TAB_ID = "file-explorer";

// Where a tab opened while the screen was narrow goes when it is wide again:
// where the wide layout opens it (the Report beside the graph, code tabs in
// the code tab set).
const wideHomeOfNewTab = (tab: TabNode) =>
  tab.getId() === REPORT_TAB_ID ? INFO_TABSET_ID : CODE_TABSET_ID;

const initialLayout: IJsonModel = {
  global: { tabEnableDrag: true },
  borders: [],
  layout: {
    type: "row",
    weight: 100,
    children: [
      {
        type: "tabset",
        id: "explorer-tabset",
        weight: 20,
        enableDeleteWhenEmpty: false,
        children: [
          {
            type: "tab",
            id: EXPLORER_TAB_ID,
            name: "Explorer",
            component: "file-explorer",
            enableClose: false,
          }
        ]
      },
      {
        type: "row",
        weight: 40,
        children: [
          {
            type: "tabset",
            weight: 50,
            children: [
              {
                type: "tab",
                id: QUERY_TAB_ID,
                name: "Query",
                component: "button",
                enableClose: false,
              }
            ]
          },
          {
            type: "tabset",
            id: INFO_TABSET_ID,
            weight: 50,
            children: [
              {
                type: "tab",
                id: GRAPH_TAB_ID,
                name: "Graph",
                component: "button",
                enableClose: false,
                // Mounted from the start, as in the wide layout where it is
                // shown: the narrow layout hides it behind the editor, and an
                // answer is fitted to the graph's pane only once it exists.
                enableRenderOnDemand: false,
              },
              {
                type: "tab",
                id: PROBLEMS_TAB_ID,
                name: "Problems",
                component: "button",
                enableClose: false,
              },
              {
                type: "tab",
                id: REPORT_TAB_ID,
                name: "Report",
                component: "button",
              },
              {
                type: "tab",
                id: "ir-view",
                name: "IR",
                component: "button",
              }
            ]
          }
        ]
      },
      {
        type: "tabset",
        id: CODE_TABSET_ID,
        weight: 40,
        enableDeleteWhenEmpty: false,
        children: [
          {
            type: "tab",
            id: CODE_PLACEHOLDER_TAB_ID,
            name: "Code",
            component: "code-placeholder",
            enableClose: false,
          }
        ]
      }
    ]
  }
};

export default function Home() {
  const [model] = useState(() => Model.fromJson(initialLayout));
  const { tabsetFor } = useNarrowLayout(model, QUERY_TAB_ID, wideHomeOfNewTab);
  const codeTabsetId = useCallback(() => tabsetFor(CODE_TABSET_ID), [tabsetFor]);
  const [query, setQuery] = useState(resolveInitialQuery);
  const [queryGraph, setQueryGraph] = useState<Graph>({
    nodes: new Map<string, Node>(),
    edges: new Map<string, Array<Edge>>(),
    has_edges: [],
    objects: new Map<string, GraphObject>(),
    edges_truncated: new Set<string>(),
  });
  /**
   * Learn a file's identity from a detail row. The skeleton ships no objects
   * map — instance and call-site rows carry their own path/project — so the
   * graph's objects fill in as detail loads, keeping navigation working.
   */
  const registerObject = useCallback(
    (objectId: string, path: string, projectId: string | null) => {
      setQueryGraph((prev) => {
        if (prev.objects.has(objectId)) return prev;
        const objects = new Map(prev.objects);
        objects.set(objectId, { path, project_id: projectId });
        return { ...prev, objects };
      });
    },
    [],
  );

  const [problems, setProblems] = useState<Problem[]>([]);
  // What the answer the graph shows says about being partial (null: whole).
  const [answerSign, setAnswerSign] = useState<AnswerSign | null>(null);
  // The last successful run (the Report tab's) and the last run the engine
  // answered, failed or not (the IR tab's). Runs, not texts: running the
  // same text again asks the tabs again.
  const [lastRun, setLastRun] = useState<QueryRun>(NO_RUN);
  const [lastExecuted, setLastExecuted] = useState<QueryRun>(NO_RUN);
  const handleQueryRun = useCallback((text: string) => {
    setLastRun((previous) => nextRun(previous, text));
    showAnswer(model, QUERY_TAB_ID, GRAPH_TAB_ID);
  }, [model]);
  const handleQueryExecuted = useCallback((text: string) => {
    setLastExecuted((previous) => nextRun(previous, text));
  }, []);
  const editorHandleRef = useRef<EditorHandle | null>(null);
  const graphViewerRef = useRef<GraphViewerHandle>(null);
  const [shareStatus, setShareStatus] = useState<ShareStatus>('idle');
  const [mode, setMode] = useState<InteractionMode>('hand');
  const [autoMerge, setAutoMerge] = useState(true);
  const { effectiveMode, panOnDrag, selectionOnDrag } = useInteractionMode(mode, setMode);
  const shareResetTimeoutRef = useRef<number | null>(null);
  const [explorerReveal, setExplorerReveal] = useState<{
    fileId: string;
    projectId: string;
    path: string;
    nonce: number;
  } | null>(null);

  const fileTreeCache = useFileTreeCache();
  const {
    codeTabs,
    codeTabsRef,
    fileContents,
    activeFileId,
    activeFileNonce,
    openFileById,
    ensureFileContent,
    handleModelChange,
  } = useCodeTabs({
    model,
    tabsetId: codeTabsetId,
    placeholderTabId: CODE_PLACEHOLDER_TAB_ID,
  });

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const applyQueryFromHash = () => {
      const decoded = getQueryFromHash(window.location.hash);
      if (decoded === null) {
        return;
      }
      setQuery(decoded);
    };

    applyQueryFromHash();
    window.addEventListener('hashchange', applyQueryFromHash);
    return () => {
      window.removeEventListener('hashchange', applyQueryFromHash);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (shareResetTimeoutRef.current !== null) {
        window.clearTimeout(shareResetTimeoutRef.current);
      }
    };
  }, []);

  const handleProblemsChange = useCallback((nextProblems: Problem[]) => {
    setProblems(nextProblems);
    const problemCount = nextProblems.length;
    const tabNode = model.getNodeById(PROBLEMS_TAB_ID);
    if (!tabNode) {
      return;
    }

    model.doAction(
      Actions.updateNodeAttributes(PROBLEMS_TAB_ID, {
        name: problemCount > 0 ? `Problems (${problemCount})` : 'Problems',
        className: problemCount > 0 ? 'problems-tab-alert' : null,
      })
    );
  }, [model]);

  // The Report lists what cut the answer. It can be closed: open it again.
  const handleOpenReport = useCallback(() => {
    if (!model.getNodeById(REPORT_TAB_ID)) {
      model.doAction(Actions.addNode(
        { type: "tab", id: REPORT_TAB_ID, name: "Report", component: "button" },
        tabsetFor(INFO_TABSET_ID),
        DockLocation.CENTER,
        -1,
        true,
      ));
      return;
    }
    model.doAction(Actions.selectTab(REPORT_TAB_ID));
  }, [model, tabsetFor]);

  const handleProblemSelect = useCallback((problem: Problem) => {
    if (!problem.range) {
      return;
    }

    showTab(model, QUERY_TAB_ID);
    editorHandleRef.current?.revealRange(problem.range);
  }, [model]);

  const handleShare = useCallback(async () => {
    const currentQuery = editorHandleRef.current?.getQuery() ?? query;
    const shareUrl = buildShareUrl(currentQuery);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', shareUrl);
    }
    const didCopy = await copyToClipboard(shareUrl);
    setShareStatus(didCopy ? 'copied' : 'error');
    if (shareResetTimeoutRef.current !== null) {
      window.clearTimeout(shareResetTimeoutRef.current);
    }
    shareResetTimeoutRef.current = window.setTimeout(() => {
      setShareStatus('idle');
    }, 2000);
  }, [query]);

  const handleRunQuery = useCallback(() => {
    editorHandleRef.current?.runQuery();
  }, []);

  const handleSaveToFile = useCallback(async () => {
    const currentQuery = editorHandleRef.current?.getQuery() ?? '';
    if (currentQuery.trim()) {
      await saveQueryToFile(currentQuery);
    }
  }, []);

  const handleOpenFromFile = useCallback(async () => {
    const content = await openQueryFromFile();
    if (content !== null) {
      editorHandleRef.current?.setQuery(content);
    }
  }, []);

  // The page's commands (Ctrl+S saves to a file, Ctrl+O opens one) run from
  // any focus: their keys are taken on the window in the capture phase, before
  // any editor, field or graph listener sees them (`lib/page_commands.ts`).
  useEffect(() => {
    const keys = pageCommandKeys((command) => {
      void (command === 'save' ? handleSaveToFile() : handleOpenFromFile());
    });
    window.addEventListener('keydown', keys.keydown, true);
    window.addEventListener('keyup', keys.keyup, true);
    return () => {
      window.removeEventListener('keydown', keys.keydown, true);
      window.removeEventListener('keyup', keys.keyup, true);
    };
  }, [handleSaveToFile, handleOpenFromFile]);

  const handleSelectFile = useCallback((focus: CodeFocus) => {
    const { object_id: objectId, start_offset: startOffset, end_offset: endOffset } = focus;
    const objectInfo = queryGraph.objects.get(objectId);
    const filePath = focus.path ?? objectInfo?.path ?? null;
    const projectId = focus.project_id ?? objectInfo?.project_id ?? null;
    void revealFile(
      { fileId: objectId, path: filePath, projectId, startOffset, endOffset: endOffset ?? null },
      { cache: fileTreeCache, openFileById },
    ).then((resolved) => {
      if (!resolved.projectId || !resolved.path) {
        return;
      }
      setExplorerReveal({
        fileId: resolved.fileId,
        projectId: resolved.projectId,
        path: resolved.path,
        nonce: Date.now(),
      });
    });
  }, [fileTreeCache, openFileById, queryGraph]);

  const handleRevealDirectory = useCallback((
    objectId: string,
    knownPath?: string | null,
    knownProject?: string | null,
  ) => {
    // Same reason as CodeFocus.path: the skeleton has no objects map, and
    // registering one is a state update that lands after this runs.
    const objectInfo = queryGraph.objects.get(objectId);
    const filePath = knownPath ?? objectInfo?.path ?? null;
    const projectId = knownProject ?? objectInfo?.project_id ?? null;
    if (!projectId || !filePath) return;
    fileTreeCache.registerFileLocation(objectId, projectId, filePath);
    void fileTreeCache.ensurePath(projectId, filePath).then(() => {
      // Also load the directory's own children so it expands with contents
      fileTreeCache.loadDirectory(projectId, filePath);
      showTab(model, EXPLORER_TAB_ID);
      setExplorerReveal({
        fileId: objectId,
        projectId,
        path: filePath,
        nonce: Date.now(),
      });
    });
  }, [fileTreeCache, model, queryGraph]);

  const handleRevealQueryRange = useCallback((start: number, end: number) => {
    const queryText = editorHandleRef.current?.getQuery() ?? '';
    const startPos = getLineColumnFromOffset(queryText, start);
    const endPos = getLineColumnFromOffset(queryText, end);
    if (startPos && endPos) {
      showTab(model, QUERY_TAB_ID);
      editorHandleRef.current?.revealRange({
        startLineNumber: startPos.lineNumber,
        startColumn: startPos.column,
        endLineNumber: endPos.lineNumber,
        endColumn: endPos.column,
      });
    }
  }, [model]);

  const handleOpenFileFromExplorer = useCallback((fileId: string, filePath: string, projectId: string, fileType?: string | null) => {
    void revealFile(
      { fileId, path: filePath, projectId, fileType: fileType ?? null, startOffset: 0, endOffset: null },
      { cache: fileTreeCache, openFileById },
    ).then((resolved) => {
      if (!resolved.projectId || !resolved.path) {
        return;
      }
      setExplorerReveal({
        fileId: resolved.fileId,
        projectId: resolved.projectId,
        path: resolved.path,
        nonce: Date.now(),
      });
    });
  }, [fileTreeCache, openFileById]);

  const factory = useCallback((node: TabNode) => {
    const component = node.getComponent();
    if (component === "code-viewer") {
      const entry = codeTabs.get(node.getId()) ?? codeTabsRef.current.get(node.getId());
      if (!entry) {
        return <div className="p-4 text-sm text-muted">Loading file…</div>;
      }
      return <CodeViewer editorParams={entry.editorParams} />;
    }

    if (component === "code-placeholder") {
      return (
        <div className="p-6 text-sm text-muted">
          Select a node from the graph to open its source code.
        </div>
      );
    }

    switch (node.getId()) {
      case QUERY_TAB_ID:
        return (
          <EditorComponent
            ref={editorHandleRef}
            query={query}
            onGraphChange={setQueryGraph}
            onProblemsChange={handleProblemsChange}
            onQueryRun={handleQueryRun}
            onQueryExecuted={handleQueryExecuted}
            onAnswerSignChange={setAnswerSign}
          />
        );
      case EXPLORER_TAB_ID:
        return (
          <FileExplorer
            cache={fileTreeCache}
            activeFileId={activeFileId}
            activeFileNonce={activeFileNonce}
            revealRequest={explorerReveal}
            onOpenFile={handleOpenFileFromExplorer}
          />
        );
      case GRAPH_TAB_ID:
        return (
          <GraphViewer
            ref={graphViewerRef}
            graph={queryGraph}
            selectFile={handleSelectFile}
            fileContents={fileContents}
            ensureFileContent={ensureFileContent}
            registerObject={registerObject}
            revealDirectory={handleRevealDirectory}
            revealQueryRange={handleRevealQueryRange}
            autoMerge={autoMerge}
            effectiveMode={effectiveMode}
            panOnDrag={panOnDrag}
            selectionOnDrag={selectionOnDrag}
            answerSign={answerSign}
            onOpenReport={handleOpenReport}
          />
        );
      case PROBLEMS_TAB_ID:
        return <Problems problems={problems} onSelectProblem={handleProblemSelect} />;
      case REPORT_TAB_ID:
        return <MarkdownReport run={lastRun} />;
      case "ir-view":
        return <IrView run={lastExecuted} />;
      default:
        return null;
    }
  }, [activeFileId, activeFileNonce, answerSign, autoMerge, codeTabs, codeTabsRef, effectiveMode, ensureFileContent, explorerReveal, fileContents, fileTreeCache, handleOpenFileFromExplorer, handleOpenReport, handleProblemSelect, handleProblemsChange, handleQueryExecuted, handleQueryRun, handleRevealDirectory, handleRevealQueryRange, handleSelectFile, lastExecuted, lastRun, panOnDrag, problems, query, queryGraph, registerObject, selectionOnDrag]);

  return (
    <main
      className="flex h-full flex-col"
      onKeyDown={keepKeysInTextFields}
      onKeyUp={keepKeysInTextFields}
    >
      <UnifiedToolbar
        onRunQuery={handleRunQuery}
        onSaveToFile={handleSaveToFile}
        onOpenFromFile={handleOpenFromFile}
        onShare={handleShare}
        shareStatus={shareStatus}
        onGraphAction={(action) => {
          const instance = graphViewerRef.current;
          if (instance) action(instance);
        }}
        mode={mode}
        onModeChange={setMode}
        autoMerge={autoMerge}
        onAutoMergeChange={setAutoMerge}
        hasGraph={queryGraph.nodes.size > 0}
      />
      <div className="flex-1 min-h-0 relative">
        <Layout model={model} factory={factory} onModelChange={handleModelChange} />
      </div>
    </main>
  );
}
