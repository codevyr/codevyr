import React, { forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import ReactFlow, {
  Background,
  SelectionMode,
  getBezierPath,
  getNodesBounds,
  Handle,
  Position,
  type EdgeProps,
  type Node as FlowNode,
  type NodeProps,
  type ReactFlowInstance,
  type Viewport,
} from 'reactflow';
import * as ContextMenu from '@radix-ui/react-context-menu';
import { type Edge as GraphEdge, type Graph, type HierarchyInfo, type Node as GraphNode, isDirectoryInstance, isSelfReference } from './graph';
import { EdgesHover, NodeHover } from './node_hover';
import {
  fetchEdgeOccurrences,
  fetchSymbolInstances,
  type EdgeOccurrencesResponse,
  type SymbolInstancesResponse,
} from './askld';
import { CodeFocus } from './code_viewer';
import { occurrencePlace } from './lib/occurrence_place';
import { GraphSearchBar } from './graph_search';
import { useGraphSearch } from './lib/use_graph_search';
import { isTextField } from './lib/text_field';
import { useHasSize } from './lib/use_has_size';
import { useScreenshot, type ScreenshotMode } from './lib/use_screenshot';
import type { InteractionMode } from './lib/use_interaction_mode';
import {
  type GraphNodeData,
  type GraphEdgeData,
  getNodeAbsolutePosition,
  getNodeSize,
  resizeParentsForNodes,
  useGraphLayout,
} from './lib/use_graph_layout';
import { EDGE_LINE_STYLES, edgeLegend, unionStatements, type EdgeLine } from './lib/edge_kinds';
import { answerSignLabel, type AnswerSign } from './lib/answer_sign';
import { LuTriangleAlert } from 'react-icons/lu';

export interface GraphViewerHandle {
  centerGraph: () => void;
  fitToView: () => void;
  resetZoom: () => void;
  redrawLayout: () => void;
  openSearch: () => void;
  takeScreenshot: (mode: ScreenshotMode) => void;
}

export interface GraphProps {
  graph: Graph;
  selectFile: (codeFocus: CodeFocus) => void;
  fileContents: Map<string, string>;
  ensureFileContent: (objectId: string) => void;
  /** Learn a file's path/project from a fetched detail row. */
  registerObject?: (objectId: string, path: string, projectId: string | null) => void;
  revealDirectory: (objectId: string, path?: string | null, projectId?: string | null) => void;
  revealQueryRange?: (start: number, end: number) => void;
  autoMerge: boolean;
  effectiveMode: InteractionMode;
  panOnDrag: number[];
  selectionOnDrag: boolean;
  /** What the shown answer says about being partial; null for a whole one. */
  answerSign?: AnswerSign | null;
  /** Open the Report, where what cut the answer is listed. */
  onOpenReport?: () => void;
}

type ActiveMenu = { kind: 'node' | 'edge'; id: string } | null;

type GraphNodeProps = NodeProps<GraphNodeData>;
type GraphEdgeProps = EdgeProps<GraphEdgeData>;

type MenuContextValue = {
  activeMenu: ActiveMenu;
  setActiveMenu: (menu: ActiveMenu) => void;
};

const MenuContext = React.createContext<MenuContextValue | null>(null);

function dismissContextMenu() {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

// Radix's menu closes itself on EVERY `window` blur — switching windows or
// tabs while inspecting a node dismissed the context menu mid-read. The
// menus are therefore CONTROLLED, and a close request that immediately
// follows a window blur is ignored. Our listener is registered at
// GraphViewer mount, before any menu opens, so it timestamps the blur
// before Radix's per-open listener reacts to it; Escape and outside clicks
// do not involve a window blur and close normally.
let lastWindowBlurAt = 0;

function trackWindowBlur() {
  lastWindowBlurAt = Date.now();
}

function isWindowBlurClose(): boolean {
  return Date.now() - lastWindowBlurAt < 150;
}

function triggerContextMenu(event: React.MouseEvent<Element>) {
  event.preventDefault();
  event.stopPropagation();
  const target = event.currentTarget;
  const rect = target.getBoundingClientRect();
  const clientX = event.clientX || rect.left + rect.width / 2;
  const clientY = event.clientY || rect.top + rect.height / 2;
  const contextEvent = new MouseEvent('contextmenu', {
    bubbles: true,
    clientX,
    clientY,
  });
  target.dispatchEvent(contextEvent);
}

function parseRgbChannel(value: string) {
  if (value.endsWith('%')) {
    const percent = Number.parseFloat(value);
    return Number.isNaN(percent) ? null : Math.round((percent / 100) * 255);
  }
  const numberValue = Number.parseFloat(value);
  return Number.isNaN(numberValue) ? null : Math.round(numberValue);
}

function parseColorToRgba(color: string) {
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    const normalize = (value: string) => Number.parseInt(value, 16);
    if (hex.length === 3) {
      const r = normalize(hex[0] + hex[0]);
      const g = normalize(hex[1] + hex[1]);
      const b = normalize(hex[2] + hex[2]);
      return { r, g, b, a: 1 };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = normalize(hex.slice(0, 2));
      const g = normalize(hex.slice(2, 4));
      const b = normalize(hex.slice(4, 6));
      const a =
        hex.length === 8 ? normalize(hex.slice(6, 8)) / 255 : 1;
      return { r, g, b, a };
    }
    return null;
  }

  if (trimmed.startsWith('rgb')) {
    const match = trimmed.match(/rgba?\(([^)]+)\)/);
    if (!match) {
      return null;
    }
    const parts = match[1].split(',').map((part) => part.trim());
    if (parts.length < 3) {
      return null;
    }
    const r = parseRgbChannel(parts[0]);
    const g = parseRgbChannel(parts[1]);
    const b = parseRgbChannel(parts[2]);
    if (r === null || g === null || b === null) {
      return null;
    }
    const a = parts[3] ? Number.parseFloat(parts[3]) : 1;
    return { r, g, b, a: Number.isNaN(a) ? 1 : a };
  }

  return null;
}

function darkenColor(color: string, amount: number) {
  const parsed = parseColorToRgba(color);
  if (!parsed) {
    return color;
  }
  const clamp = (value: number) => Math.max(0, Math.min(255, value));
  const darkenChannel = (value: number) => clamp(Math.round(value * (1 - amount)));
  const r = darkenChannel(parsed.r);
  const g = darkenChannel(parsed.g);
  const b = darkenChannel(parsed.b);
  if (parsed.a < 1) {
    return `rgba(${r}, ${g}, ${b}, ${parsed.a.toFixed(3)})`;
  }
  return `rgb(${r}, ${g}, ${b})`;
}


function GraphNodeComponent({ id, data, selected }: GraphNodeProps) {
  const menuContext = useContext(MenuContext);
  const activeMenu = menuContext?.activeMenu ?? null;
  const setActiveMenu = menuContext?.setActiveMenu;
  const { node, graph, fileContents, ensureFileContent, selectFile, isGroupNode, revealDirectory, revealQueryRange, hiddenRefEdges, truncatedRefSymbols, registerObject } = data;
  const displayLabel = data.label ?? node.label;
  const nodeStyle = node.color
    ? ({ '--graph-node-color': node.color } as React.CSSProperties)
    : undefined;
  const isOpen = activeMenu?.kind === 'node' && activeMenu.id === id;
  const isSelected = selected ?? false;
  // Skeleton nodes carry counts and a container flag, not instances.
  const instanceCount = node.instance_count;
  const isDirectoryNode = isGroupNode || node.is_directory;

  const hasHiddenRefs = (hiddenRefEdges?.length ?? 0) > 0
    || (truncatedRefSymbols?.length ?? 0) > 0;

  const closeMenu = useCallback(() => dismissContextMenu(), []);

  const wrappedSelectFile = useCallback(
    (codeFocus: CodeFocus) => {
      selectFile(codeFocus);
      closeMenu();
    },
    [selectFile, closeMenu],
  );

  const wrappedFocusNode = useCallback(
    (nodeId: string) => {
      data.focusNode(nodeId);
      closeMenu();
    },
    [data, closeMenu],
  );

  const wrappedRevealDirectory = useCallback(
    (objectId: string, path?: string | null, projectId?: string | null) => {
      revealDirectory(objectId, path, projectId);
      closeMenu();
    },
    [revealDirectory, closeMenu],
  );

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.shiftKey || event.ctrlKey || event.metaKey) return;

      // A node carries no instance inline, so any direct action fetches
      // first. A container node reveals itself in the file tree; a node with
      // exactly ONE instance jumps to it (nothing to choose, same rule as a
      // single-call-site edge). Anything else opens the menu, which loads
      // the instances and lets the user pick — guessing a representative is
      // what made a directory node's list render empty.
      // Only a filesystem symbol is revealable in the tree. A module also
      // renders as a group, but it is a logical grouping — clicking it
      // should open its hover, not jump the file tree.
      const revealable = node.symbol_type === 'Directory' || node.symbol_type === 'File';
      if (revealable && !hasHiddenRefs) {
        void (async () => {
          try {
            const response = await fetchSymbolInstances(
              node.symbol_ids[0],
              null,
              undefined,
              node.parent_symbol,
            );
            if (!response.ok) return;
            const data: SymbolInstancesResponse = await response.json();
            // A directory's own object is its self-reference (the empty
            // 1..0 range), not whichever instance sorts first — those point
            // at the files it contains.
            const row =
              data.rows.find((r) => r.start_offset === 1 && r.end_offset === 0) ?? data.rows[0];
            if (!row) return;
            registerObject?.(row.object_id, row.path, row.project_id);
            revealDirectory(row.object_id, row.path, row.project_id);
            setActiveMenu?.(null);
          } catch {
            // Best-effort; the menu's "Reveal in tree" remains.
          }
        })();
        return;
      }

      if (instanceCount === 1 && !hasHiddenRefs) {
        void (async () => {
          try {
            const response = await fetchSymbolInstances(
              node.symbol_ids[0],
              null,
              1,
              node.parent_symbol,
            );
            if (!response.ok) return;
            const data: SymbolInstancesResponse = await response.json();
            const row = data.rows[0];
            if (!row) return;
            registerObject?.(row.object_id, row.path, row.project_id);
            selectFile({
              object_id: row.object_id,
              start_offset: row.start_offset,
              end_offset: row.end_offset,
              path: row.path,
              project_id: row.project_id,
            });
            setActiveMenu?.(null);
          } catch {
            // Best-effort navigation; the menu stays available.
          }
        })();
        return;
      }

      if (isOpen) {
        setActiveMenu?.(null);
        return;
      }
      triggerContextMenu(event);
    },
    [instanceCount, hasHiddenRefs, node, isOpen, registerObject, revealDirectory, selectFile, setActiveMenu],
  );

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open && isWindowBlurClose()) {
        return; // a window switch is not a dismissal
      }
      setActiveMenu?.(open ? { kind: 'node', id } : null);
    },
    [id, setActiveMenu],
  );

  return (
    <ContextMenu.Root open={isOpen} onOpenChange={handleOpenChange}>
      <ContextMenu.Trigger asChild>
        <div
          className={isGroupNode
            ? `graph-group-node${isSelected ? ' graph-group-node-selected' : ''}`
            : `graph-node${isSelected ? ' graph-node-selected' : ''}`}
          data-testid={`graph-node-${id}`}
          style={isGroupNode ? { width: '100%', height: '100%' } : nodeStyle}
          title={node.label}
          onClick={handleClick}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <Handle id="target-top" type="target" position={Position.Top} />
          {isGroupNode
            ? <div className="graph-group-node-header">{displayLabel}</div>
            : displayLabel}
          <Handle id="source-bottom" type="source" position={Position.Bottom} />
          <Handle
            id="target-top-right"
            type="target"
            position={Position.Top}
            className="graph-handle-hidden"
            style={{ left: '75%' }}
          />
          <Handle
            id="source-right"
            type="source"
            position={Position.Right}
            className="graph-handle-hidden"
          />
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="context-menu-content"
          data-testid={`context-menu-node-${id}`}
        >
          <NodeHover
            node={node}
            graph={graph}
            setCodeFocus={wrappedSelectFile}
            focusNode={wrappedFocusNode}
            fileContents={fileContents}
            ensureFileContent={ensureFileContent}
            isGroupNode={isDirectoryNode}
            revealDirectory={wrappedRevealDirectory}
            hiddenRefEdges={hiddenRefEdges}
            truncatedRefSymbols={truncatedRefSymbols}
            registerObject={registerObject}
            revealQueryRange={revealQueryRange}
            onAction={closeMenu}
          />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function GraphEdgeComponent({
  id,
  data,
  selected,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
}: GraphEdgeProps) {
  const menuContext = useContext(MenuContext);
  const activeMenu = menuContext?.activeMenu ?? null;
  const setActiveMenu = menuContext?.setActiveMenu;
  const edges = data?.edges;
  const edgesList = useMemo(() => edges ?? [], [edges]);
  const graph = data?.graph;
  const selectFile = data?.selectFile;
  const isOpen = activeMenu?.kind === 'edge' && activeMenu.id === id;
  const isSelected = selected ?? false;
  const isSelfLoop = source === target;

  const closeMenu = useCallback(() => dismissContextMenu(), []);

  const wrappedSelectFile = useCallback(
    (codeFocus: CodeFocus) => {
      selectFile?.(codeFocus);
      closeMenu();
    },
    [selectFile, closeMenu],
  );

  let edgePath = '';
  // Where the edge's words are written: the middle of the curve.
  let labelX = 0;
  let labelY = 0;
  const edgeBaseColor =
    typeof style?.stroke === 'string'
      ? style.stroke
      : 'var(--graph-edge-color)';
  // A selected edge is its own colour, darker.  The unstated line keeps its
  // token; the other tokens are darkened the way that token is defined.
  const selectedEdgeColor = edgeBaseColor === 'var(--graph-edge-color)'
    ? 'var(--graph-edge-color-selected)'
    : edgeBaseColor.startsWith('var(')
      ? `color-mix(in srgb, ${edgeBaseColor} 70%, #000)`
      : darkenColor(edgeBaseColor, 0.35);
  const baseStrokeWidth =
    typeof style?.strokeWidth === 'number' ? style.strokeWidth : 3;
  const edgeStyle = isSelected
    ? {
        ...(style ?? {}),
        stroke: selectedEdgeColor,
        strokeWidth: baseStrokeWidth + 1,
        filter: 'drop-shadow(0 2px 4px rgba(15, 23, 42, 0.2))',
      }
    : style;

  if (isSelfLoop) {
    const loopOffsetX = 70;
    const loopOffsetY = 50;
    const control1X = sourceX + loopOffsetX;
    const control1Y = sourceY - loopOffsetY;
    const control2X = targetX;
    const control2Y = targetY - loopOffsetY;
    edgePath = `M ${sourceX} ${sourceY}
      C ${control1X} ${control1Y} ${control2X} ${control2Y} ${targetX} ${targetY}`;
    // The point of a cubic at its middle.
    labelX = (sourceX + 3 * control1X + 3 * control2X + targetX) / 8;
    labelY = (sourceY + 3 * control1Y + 3 * control2Y + targetY) / 8;
  } else {
    const entryOffset = 12;
    const targetDir = (() => {
      switch (targetPosition) {
        case Position.Left:
          return { x: -1, y: 0 };
        case Position.Right:
          return { x: 1, y: 0 };
        case Position.Bottom:
          return { x: 0, y: 1 };
        case Position.Top:
        default:
          return { x: 0, y: -1 };
      }
    })();
    const preTargetX = targetX + targetDir.x * entryOffset;
    const preTargetY = targetY + targetDir.y * entryOffset;
    const [curvePath, curveX, curveY] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX: preTargetX,
      targetY: preTargetY,
      targetPosition,
    });
    edgePath = `${curvePath} L ${targetX},${targetY}`;
    labelX = curveX;
    labelY = curveY;
  }
  const label = data?.drawing?.label ?? null;

  const handleClick = useCallback(
    (event: React.MouseEvent<SVGGElement>) => {
      if (event.shiftKey || event.ctrlKey || event.metaKey) return;
      if (edgesList.length === 0) {
        return;
      }

      // An edge carries no call site inline. With exactly ONE call site
      // there is nothing to choose, so fetch it and jump — the direct
      // navigation is preserved without the response ever guessing a
      // representative occurrence. With several, open the menu and let the
      // user pick from the loaded list. The jump goes where the occurrence
      // happened: for a relation that is its witness, the first of however
      // many places made it so; the menu says how many.
      const edge = edgesList[0];
      if (edgesList.length === 1 && edge.occurrence_count === 1 && selectFile) {
        void (async () => {
          try {
            const response = await fetchEdgeOccurrences(
              edge.from_symbol,
              edge.to_symbol,
              null,
              1,
            );
            if (!response.ok) return;
            const data: EdgeOccurrencesResponse = await response.json();
            const row = data.rows[0];
            if (!row) return;
            selectFile(occurrencePlace(row));
            setActiveMenu?.(null);
          } catch {
            // Navigation is best-effort; the menu remains available.
          }
        })();
        return;
      }

      if (isOpen) {
        setActiveMenu?.(null);
        return;
      }

      triggerContextMenu(event);
    },
    [edgesList, isOpen, selectFile, setActiveMenu],
  );

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open && isWindowBlurClose()) {
        return; // a window switch is not a dismissal
      }
      setActiveMenu?.(open ? { kind: 'edge', id } : null);
    },
    [id, setActiveMenu],
  );

  if (!data) {
    return null;
  }

  return (
    <ContextMenu.Root open={isOpen} onOpenChange={handleOpenChange}>
      <ContextMenu.Trigger asChild>
        <g
          className={`graph-edge${isSelected ? ' graph-edge-selected' : ''}`}
          data-testid={`graph-edge-${id}`}
          onClick={handleClick}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <path
            d={edgePath}
            className="react-flow__edge-path"
            markerEnd={markerEnd}
            style={edgeStyle}
          />
          <path d={edgePath} className="graph-edge-hit" />
          {label && (
            <text
              x={labelX}
              y={labelY}
              className="graph-edge-label"
              data-testid={`graph-edge-label-${id}`}
              textAnchor="middle"
              dominantBaseline="central"
            >
              {label}
            </text>
          )}
        </g>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="context-menu-content"
          data-testid={`context-menu-edge-${id}`}
        >
          <EdgesHover
            edges={edgesList}
            graph={data.graph}
            setCodeFocus={wrappedSelectFile}
            fileContents={data.fileContents}
            ensureFileContent={data.ensureFileContent}
            onAction={closeMenu}
          />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** One line of the legend: the line as the graph draws it, and its words. */
function LegendLine({ line }: { line: EdgeLine }) {
  const look = EDGE_LINE_STYLES[line];
  return (
    <svg width="30" height="8" viewBox="0 0 38 10" aria-hidden="true">
      <line
        x1="1"
        y1="5"
        x2="28"
        y2="5"
        stroke={look.stroke}
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={look.dash}
      />
      {look.arrow === 'closed' ? (
        <polygon points="27,1 36,5 27,9" fill={look.stroke} />
      ) : (
        <polyline
          points="28,1 36,5 28,9"
          fill="none"
          stroke={look.stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/**
 * What the lines of this graph mean, in the report's words.  Shown only when
 * some edge states something: a graph of an index that states nothing is
 * drawn as it always was, legend and all.
 */
function GraphLegend({
  lines,
  contains,
}: {
  lines: Array<{ line: EdgeLine; text: string }>;
  contains: boolean;
}) {
  if (lines.length === 0) {
    return null;
  }
  return (
    <div className="graph-legend" data-testid="graph-legend">
      {lines.map((entry) => (
        <div key={entry.line} className="graph-legend-row" data-testid={`graph-legend-${entry.line}`}>
          <LegendLine line={entry.line} />
          <span>{entry.text}</span>
        </div>
      ))}
      {contains && (
        <div className="graph-legend-row" data-testid="graph-legend-contains">
          <span className="graph-legend-box" aria-hidden="true" />
          <span>▸ contains: a box inside a box</span>
        </div>
      )}
    </div>
  );
}

/**
 * One line above the graph when the answer it shows is partial: the engine's
 * sentence, or how many the Report lists. It takes its own row instead of
 * covering the graph, and it comes and goes only with a new answer. A tap
 * opens the Report.
 */
function AnswerSignLine({ sign, onOpenReport }: { sign: AnswerSign; onOpenReport?: () => void }) {
  const label = answerSignLabel(sign);
  return (
    <button
      type="button"
      className="graph-answer-sign"
      data-testid="graph-answer-sign"
      title={sign.kind === 'message' ? `${label}\n\nOpen the Report` : 'Open the Report'}
      onClick={onOpenReport}
    >
      <LuTriangleAlert className="graph-answer-sign-icon" aria-hidden="true" />
      <span className="graph-answer-sign-text">{label}</span>
    </button>
  );
}

export const GraphViewer = forwardRef<GraphViewerHandle, GraphProps>(function GraphViewer({
  graph,
  selectFile,
  fileContents,
  ensureFileContent,
  registerObject,
  revealDirectory,
  revealQueryRange,
  autoMerge,
  effectiveMode,
  panOnDrag,
  selectionOnDrag,
  answerSign,
  onOpenReport,
}, ref) {
  const nodeTypes = useMemo(() => ({ graphNode: GraphNodeComponent }), []);
  const edgeTypes = useMemo(() => ({ graphEdge: GraphEdgeComponent }), []);

  // Registered at mount — before any menu opens — so the blur timestamp is
  // written before Radix's per-open blur listener fires (see
  // isWindowBlurClose).
  useEffect(() => {
    window.addEventListener('blur', trackWindowBlur);
    return () => window.removeEventListener('blur', trackWindowBlur);
  }, []);

  const {
    nodes, edges, setNodes,
    handleNodesChange, handleEdgesChange,
    mergedGraph, layoutGen,
    positionsRef, hierarchyRef, nodesRef,
    reactFlowInstanceRef,
    fitPendingAnswer,
    focusNode,
    handleRelayout,
  } = useGraphLayout({ graph, selectFile, fileContents, ensureFileContent, registerObject, revealDirectory, revealQueryRange, autoMerge });

  const [renderAllForCapture, setRenderAllForCapture] = useState(false);
  const handleScreenshot = useScreenshot({ nodesRef, renderAllForCapture, setRenderAll: setRenderAllForCapture, reactFlowInstanceRef });

  const search = useGraphSearch({ mergedGraph, nodes, focusNode });
  const searchInputRef = useRef<HTMLInputElement>(null);

  const searchOpen = search.open;
  const openSearch = useCallback(() => {
    searchOpen();
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, [searchOpen]);

  // Ctrl+F opens graph search. In a text field the key is the field's; the
  // search field itself handles it (`graph_search.tsx`).
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'f' && (e.ctrlKey || e.metaKey)) {
        if (isTextField(e.target)) return;
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openSearch]);

  // Apply search highlight classes to nodes.
  // Returns the same array reference when nothing changed to avoid triggering
  // a nodes → matches → matchSet → setNodes infinite re-render loop.
  useEffect(() => {
    setNodes((currentNodes) => {
      let changed = false;
      const result = currentNodes.map((node) => {
        let className: string | undefined;
        if (search.matchSet.size > 0 && search.matchSet.has(node.id)) {
          className = node.id === search.currentMatchId
            ? 'graph-node-search-match graph-node-search-active'
            : 'graph-node-search-match';
        }
        if (node.className === className) return node;
        changed = true;
        return { ...node, className };
      });
      return changed ? result : currentNodes;
    });
  }, [search.matchSet, search.currentMatchId, setNodes]);

  const [activeMenu, setActiveMenu] = useState<ActiveMenu>(null);

  const resolvedActiveMenu = useMemo(() => {
    if (!activeMenu) {
      return null;
    }
    if (activeMenu.kind === 'node' && !mergedGraph.nodes.has(activeMenu.id)) {
      return null;
    }
    if (activeMenu.kind === 'edge' && !mergedGraph.edges.has(activeMenu.id)) {
      return null;
    }
    return activeMenu;
  }, [activeMenu, mergedGraph]);

  const menuContextValue = useMemo(
    () => ({ activeMenu: resolvedActiveMenu, setActiveMenu }),
    [resolvedActiveMenu],
  );

  const handleInit = useCallback((instance: ReactFlowInstance) => {
    reactFlowInstanceRef.current = instance;
    fitPendingAnswer();
  }, [reactFlowInstanceRef, fitPendingAnswer]);

  // The canvas is drawn only while its pane has a box: a tab the layout does
  // not show (the graph behind the editor on a narrow screen, or behind
  // another answer tab) is `display: none`, and React Flow cannot draw in
  // 0 × 0. The graph itself (nodes, positions, layout) lives above the
  // canvas and stays; the canvas keeps its viewport across.
  const paneRef = useRef<HTMLDivElement>(null);
  const [savedViewport, setSavedViewport] = useState<Viewport | undefined>(undefined);
  const handlePaneHidden = useCallback(() => {
    setSavedViewport(reactFlowInstanceRef.current?.getViewport());
    reactFlowInstanceRef.current = null;
  }, [reactFlowInstanceRef]);
  const paneHasSize = useHasSize(paneRef, handlePaneHidden);

  const handleCenterGraph = useCallback(() => {
    if (nodes.length === 0) {
      return;
    }
    const bounds = getNodesBounds(nodes);
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    const currentZoom =
      reactFlowInstanceRef.current?.getViewport().zoom ?? 1;
    reactFlowInstanceRef.current?.setCenter(centerX, centerY, { zoom: currentZoom });
  }, [nodes, reactFlowInstanceRef]);

  const handleNodeDragStop = useCallback(
    (_event: React.MouseEvent, draggedNode: FlowNode<GraphNodeData>) => {
      const selectedCount = nodesRef.current.filter((n) => n.selected).length;
      if (selectedCount > 1) return;
      const hierarchy = hierarchyRef.current;
      if (!hierarchy.childToParent.has(draggedNode.id)) return;
      setNodes((currentNodes) => {
        const resized = resizeParentsForNodes([draggedNode.id], currentNodes, hierarchy);
        positionsRef.current = new Map(resized.map((n) => [n.id, n.position]));
        return resized;
      });
    },
    [setNodes, nodesRef, hierarchyRef, positionsRef],
  );

  const handleSelectionDragStop = useCallback(
    (_event: React.MouseEvent, draggedNodes: FlowNode<GraphNodeData>[]) => {
      const hierarchy = hierarchyRef.current;
      setNodes((currentNodes) => {
        const resized = resizeParentsForNodes(draggedNodes.map((n) => n.id), currentNodes, hierarchy);
        positionsRef.current = new Map(resized.map((n) => [n.id, n.position]));
        return resized;
      });
    },
    [setNodes, hierarchyRef, positionsRef],
  );

  const handleFitToView = useCallback(() => {
    reactFlowInstanceRef.current?.fitView({ padding: 0.2 });
  }, [reactFlowInstanceRef]);

  const handleResetZoom = useCallback(() => {
    if (nodes.length === 0) {
      return;
    }
    const bounds = getNodesBounds(nodes);
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    reactFlowInstanceRef.current?.setCenter(centerX, centerY, { zoom: 1 });
  }, [nodes, reactFlowInstanceRef]);

  useImperativeHandle(ref, () => ({
    centerGraph: handleCenterGraph,
    fitToView: handleFitToView,
    resetZoom: handleResetZoom,
    redrawLayout: handleRelayout,
    openSearch,
    takeScreenshot: handleScreenshot,
  }), [handleCenterGraph, handleFitToView, handleResetZoom, handleRelayout, openSearch, handleScreenshot]);

  // Group node bodies have pointer-events: none so edges underneath stay clickable.
  // When a pane click/contextmenu falls inside a group, forward it to the group's
  // header element.  Reads only from refs — stable with empty deps.
  const forwardPaneEventToGroup = useCallback(
    (clientX: number, clientY: number, action: (header: HTMLElement) => void) => {
      setActiveMenu(null);
      const instance = reactFlowInstanceRef.current;
      if (!instance) return;
      const flowPos = instance.screenToFlowPosition({ x: clientX, y: clientY });
      // Find the innermost (deepest) group node containing the click point.
      let bestNode: FlowNode<GraphNodeData> | null = null;
      let bestDepth = -1;
      for (const node of nodesRef.current) {
        if (!node.data.isGroupNode) continue;
        const pos = getNodeAbsolutePosition(node);
        const { width, height } = getNodeSize(node);
        if (flowPos.x >= pos.x && flowPos.x <= pos.x + width &&
            flowPos.y >= pos.y && flowPos.y <= pos.y + height) {
          let depth = 0;
          let parentId = hierarchyRef.current.childToParent.get(node.id);
          while (parentId) {
            depth++;
            parentId = hierarchyRef.current.childToParent.get(parentId);
          }
          if (depth > bestDepth) {
            bestDepth = depth;
            bestNode = node;
          }
        }
      }
      if (!bestNode) return;
      const header = document.querySelector(
        `[data-testid="graph-node-${bestNode.id}"] .graph-group-node-header`,
      ) as HTMLElement | null;
      if (header) action(header);
    },
    [setActiveMenu, reactFlowInstanceRef, nodesRef, hierarchyRef],
  );

  const handlePaneClick = useCallback(
    (event: React.MouseEvent) => {
      forwardPaneEventToGroup(event.clientX, event.clientY, (header) => header.click());
    },
    [forwardPaneEventToGroup],
  );

  const handlePaneContextMenu = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      forwardPaneEventToGroup(event.clientX, event.clientY, (header) => {
        header.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          clientX: event.clientX,
          clientY: event.clientY,
        }));
      });
    },
    [forwardPaneEventToGroup],
  );

  const legendLines = useMemo(
    () => edgeLegend(edges.map((edge) => unionStatements(edge.data?.edges ?? []))),
    [edges],
  );

  const shouldExposeMetadata = process.env.NODE_ENV !== 'production';
  const shouldOnlyRenderVisibleElements =
    typeof navigator === 'undefined' ? true : !navigator.webdriver;

  return (
    <div className="flex flex-col h-full">
      {shouldExposeMetadata && (
        <div
          aria-hidden="true"
          data-testid="graph-metadata"
          data-node-count={mergedGraph.nodes.size}
          data-layout-gen={layoutGen}
          style={{ display: 'none' }}
        />
      )}
      {answerSign && <AnswerSignLine sign={answerSign} onOpenReport={onOpenReport} />}
      <div ref={paneRef} className="flex-1 min-h-0 relative">
        {search.isOpen && (
          <GraphSearchBar
            query={search.query}
            setQuery={search.setQuery}
            matches={search.matches}
            currentIndex={search.currentIndex}
            goToNext={search.goToNext}
            goToPrevious={search.goToPrevious}
            close={search.close}
            inputRef={searchInputRef}
          />
        )}
        <MenuContext.Provider value={menuContextValue}>
          {paneHasSize && (
            <ReactFlow
              className={effectiveMode === 'select' ? 'graph-select-mode' : undefined}
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={handleNodesChange}
              onEdgesChange={handleEdgesChange}
              onInit={handleInit}
              defaultViewport={savedViewport}
              minZoom={0.1}
              onPaneClick={handlePaneClick}
              onPaneContextMenu={handlePaneContextMenu}
              onNodeDragStart={() => setActiveMenu(null)}
              onNodeDragStop={handleNodeDragStop}
              onSelectionDragStart={() => setActiveMenu(null)}
              onSelectionDragStop={handleSelectionDragStop}
              onlyRenderVisibleElements={shouldOnlyRenderVisibleElements && !renderAllForCapture}
              nodesDraggable
              panOnDrag={panOnDrag}
              selectionOnDrag={selectionOnDrag}
              selectionMode={SelectionMode.Partial}
              multiSelectionKeyCode="Shift"
              nodesConnectable={false}
            >
              <Background gap={20} color="var(--graph-grid-color)" />
            </ReactFlow>
          )}
        </MenuContext.Provider>
        <GraphLegend lines={legendLines} contains={mergedGraph.has_edges.length > 0} />
      </div>
    </div>
  );
});
