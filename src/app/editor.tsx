'use client';

import React, { useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { Editor, Monaco } from '@monaco-editor/react';
import { keepKeysInEditor } from './lib/editor_keys';
import type { editor as MonacoEditor, IRange } from 'monaco-editor';
import { Node, Edge, Graph, GraphObject, QueryStatement } from './graph';
import { setupEditorTestApis } from './testing/editor_test_utils';

import { fetchLanguage, fetchQuery } from './askld';
import { loadAsklLanguage, registerAskl } from './monaco-askl-language';
import { Problem } from './problems';
import { getLineColumnFromOffset } from './lib/offsets';
import { writeLastQuery } from './lib/last_query';
import { warningMessage } from './lib/warnings';
import { answerSign, type AnswerSign } from './lib/answer_sign';

export interface EditorHandle {
    revealRange: (range: IRange) => void;
    getQuery: () => string;
    setQuery: (nextQuery: string) => void;
    runQuery: () => void;
}

interface EditorProps {
    query: string;
    onGraphChange: (graph: Graph) => void;
    onProblemsChange?: (problems: Problem[]) => void;
    /** Fires with the query text each time a query is successfully run. */
    onQueryRun?: (queryText: string) => void;
    /** Fires with the query text each time the engine answers a run, failed or not. */
    onQueryExecuted?: (queryText: string) => void;
    /** Fires with each answer the graph shows: what it says about being partial. */
    onAnswerSignChange?: (sign: AnswerSign | null) => void;
}

/**
 * The skeleton wire shape (`/query?detail=skeleton`): symbol relationships
 * only. Nodes carry no instances and edges no call sites — both are fetched
 * per node/edge when opened. There is no `objects` map either; detail rows
 * carry their own paths.
 */
interface SkeletonNode {
    id: string;
    symbol_ids: Array<string>;
    label: string;
    symbol_type?: string;
    is_directory: boolean;
    instance_count: number;
    parent_symbol?: string | null;
    query_statements?: Array<QueryStatement>;
}

interface SkeletonEdge {
    from: string;
    to: string;
    from_symbol: string;
    to_symbol: string;
    occurrence_count: number;
    /** What the edge states; absent when nothing is. */
    kinds?: Array<string>;
    /** Absent when true. */
    refers?: boolean;
}

interface RustGraph {
    nodes: Array<SkeletonNode>;
    edges: Array<SkeletonEdge>;
    has_edges?: Array<{ parent: string; child: string }>;
    warnings?: QueryDiagnostic[];
    /** Symbol ids whose out-edge list the server capped (fetch-more). */
    edges_truncated?: Array<string>;
    /** Some statement had more symbols than its result budget. */
    truncated?: boolean;
    /** A read stopped at its limit; a warning says in which statement. */
    incomplete?: boolean;
}

interface QueryDiagnostic {
    message: string;
    location?: InputLocation;
    line_col?: LineColLocation;
    path?: string | null;
    line?: string;
    /** Typed name for a no-match diagnostic (e.g. `vfs_rea`). */
    token?: string | null;
    /** Nearest existing symbol names for a no-match typo. */
    suggestions?: string[];
    /** True when the name exists but was excluded by a filter/scope. */
    name_exists?: boolean;
}

type PositionTuple = [number, number];

type InputLocation =
    | { Pos: number }
    | { Span: [number, number] };

type LineColLocation =
    | { Pos: PositionTuple }
    | { Span: [PositionTuple, PositionTuple] };

const QUERY_ERROR_MARKER_OWNER = 'askl-query-error';

const defaultMarkerRange: IRange = {
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: 1,
    endColumn: 1,
};

function normalizePositionTuple(value: unknown): { lineNumber: number; column: number } | null {
    if (!Array.isArray(value) || value.length < 2) {
        return null;
    }

    const [line, column] = value;
    if (typeof line !== 'number' || typeof column !== 'number') {
        return null;
    }

    return {
        lineNumber: Math.max(1, line),
        column: Math.max(1, column),
    };
}

function getRangeFromLineCol(lineCol?: LineColLocation | null): IRange | null {
    if (!lineCol || typeof lineCol !== 'object') {
        return null;
    }

    if ('Pos' in lineCol) {
        const pos = normalizePositionTuple(lineCol.Pos);
        if (!pos) {
            return null;
        }

        return {
            startLineNumber: pos.lineNumber,
            startColumn: pos.column,
            endLineNumber: pos.lineNumber,
            endColumn: pos.column + 1,
        };
    }

    if ('Span' in lineCol) {
        const span = lineCol.Span;
        if (!Array.isArray(span) || span[0] == null) {
            return null;
        }

        const startPos = normalizePositionTuple(span[0]);
        const endPos = normalizePositionTuple(span[1] ?? span[0]);
        if (!startPos || !endPos) {
            return null;
        }

        return {
            startLineNumber: startPos.lineNumber,
            startColumn: startPos.column,
            endLineNumber: endPos.lineNumber,
            endColumn: Math.max(startPos.lineNumber === endPos.lineNumber ? startPos.column + 1 : 1, endPos.column),
        };
    }

    return null;
}

function getRangeFromOffsetLocation(source: string, location?: InputLocation | null): IRange | null {
    if (!location || typeof location !== 'object') {
        return null;
    }

    if ('Pos' in location) {
        const pos = getLineColumnFromOffset(source, location.Pos);
        if (!pos) {
            return null;
        }

        return {
            startLineNumber: pos.lineNumber,
            startColumn: pos.column,
            endLineNumber: pos.lineNumber,
            endColumn: pos.column + 1,
        };
    }

    if ('Span' in location) {
        const span = location.Span;
        if (!Array.isArray(span) || span[0] == null) {
            return null;
        }

        const startPos = getLineColumnFromOffset(source, span[0]);
        const endPos = getLineColumnFromOffset(source, span[1] ?? span[0]);
        if (!startPos || !endPos) {
            return null;
        }

        return {
            startLineNumber: startPos.lineNumber,
            startColumn: startPos.column,
            endLineNumber: endPos.lineNumber,
            endColumn: Math.max(startPos.lineNumber === endPos.lineNumber ? startPos.column + 1 : 1, endPos.column),
        };
    }

    return null;
}

function getRangeFromLocation(source: string, location?: InputLocation | null, lineCol?: LineColLocation | null): IRange | null {
    return getRangeFromOffsetLocation(source, location) ?? getRangeFromLineCol(lineCol);
}

function applyEditorErrorMarker(monacoInstance: Monaco | null, editor: MonacoEditor.ICodeEditor, message: string, range?: IRange | null) {
    if (!monacoInstance) {
        return;
    }

    const model = editor.getModel();
    if (!model) {
        return;
    }

    const markerRange = range ?? defaultMarkerRange;
    monacoInstance.editor.setModelMarkers(model, QUERY_ERROR_MARKER_OWNER, [
        {
            ...markerRange,
            severity: monacoInstance.MarkerSeverity.Error,
            message,
        },
    ]);

    editor.revealPositionInCenter({ lineNumber: markerRange.startLineNumber, column: markerRange.startColumn });
}

function clearEditorErrorMarker(monacoInstance: Monaco | null, editor: MonacoEditor.ICodeEditor) {
    if (!monacoInstance) {
        return;
    }

    const model = editor.getModel();
    if (!model) {
        return;
    }

    monacoInstance.editor.setModelMarkers(model, QUERY_ERROR_MARKER_OWNER, []);
}

let problemIdCounter = 0;

function nextProblemId() {
    problemIdCounter += 1;
    return `problem-${problemIdCounter}`;
}

function buildProblem(message: string, severity: Problem['severity'], range?: IRange | null, extras?: Partial<Problem>): Problem {
    return {
        id: extras?.id ?? nextProblemId(),
        message,
        severity,
        range,
        source: extras?.source ?? null,
        lineText: extras?.lineText ?? null,
    };
}

function buildProblemsFromWarnings(warnings: QueryDiagnostic[] | undefined, sourceText: string): Problem[] {
    if (!warnings || !Array.isArray(warnings)) {
        return [];
    }

    return warnings.map(warning => {
        const range = getRangeFromLocation(sourceText, warning.location, warning.line_col);
        return buildProblem(warningMessage(warning), 'warning', range, {
            source: warning.path ?? 'warning',
            lineText: warning.line ?? null,
        });
    });
}

async function handleQueryFailure(response: Response, monacoInstance: Monaco | null, editor: MonacoEditor.ICodeEditor, sourceText: string): Promise<Problem[]> {
    const body = await response.text().catch(() => '');
    try {
        const errorData: QueryDiagnostic = JSON.parse(body);
        const range = getRangeFromLocation(sourceText, errorData.location, errorData.line_col);
        applyEditorErrorMarker(monacoInstance, editor, errorData.message || 'Query failed', range);
        return [
            buildProblem(errorData.message || 'Query failed', 'error', range, {
                source: errorData.path ?? 'parser',
                lineText: errorData.line ?? null,
            }),
        ];
    } catch {
        const msg = body || `Query failed (${response.status})`;
        applyEditorErrorMarker(monacoInstance, editor, msg);
        return [buildProblem(msg, 'error', defaultMarkerRange)];
    }
}

export const EditorComponent = React.forwardRef<EditorHandle, EditorProps>(function EditorComponent({ query, onGraphChange, onProblemsChange, onQueryRun, onQueryExecuted, onAnswerSignChange }: EditorProps, ref) {
    const testCleanupRef = useRef<(() => void) | null>(null);
    const monacoRef = useRef<Monaco | null>(null);
    const editorInstanceRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
    const queryRef = useRef(query);
    const queryGraph = useCallback(async (ed: MonacoEditor.ICodeEditor) => {
        console.log('submit-query');
        // The one retry rule: while the language has not arrived, each run
        // asks for it again (a no-op once it has, or while a request is out).
        if (monacoRef.current) {
            void loadAsklLanguage(monacoRef.current, fetchLanguage);
        }
        try {
            const queryText = ed.getValue();
            const response = await fetchQuery(queryText);
            // The engine answered: the run is over, whatever it answered.
            onQueryExecuted?.(queryText);
            if (!response.ok) {
                const problems = await handleQueryFailure(response, monacoRef.current, ed, queryText);
                onProblemsChange?.(problems);
                return;
            }

            const data: RustGraph = await response.json();
            console.log('data is', data);
            const nodes = new Map<string, Node>();
            data.nodes.forEach((node) => {
                nodes.set(node.id, {
                    id: node.id,
                    symbol_ids: node.symbol_ids,
                    label: node.label,
                    symbol_type: node.symbol_type,
                    is_directory: node.is_directory,
                    instance_count: node.instance_count,
                    ...(node.parent_symbol ? { parent_symbol: node.parent_symbol } : {}),
                    ...(node.query_statements ? { query_statements: node.query_statements } : {}),
                });
            });

            // Files are learned as detail loads — every instance/occurrence
            // row carries its own path — so the graph starts with none.
            const objects = new Map<string, GraphObject>();

            // One edge per (from, to) pair; the id is computed here. The Map
            // stays keyed by id with an array value because the renderer and
            // the merge transform expect that shape.
            const edgeMap: Map<string, Array<Edge>> = new Map();
            data.edges.forEach(edge => {
                const id = `${edge.from}-${edge.to}`;
                edgeMap.set(id, [{
                    id,
                    from: edge.from,
                    to: edge.to,
                    from_symbol: edge.from_symbol,
                    to_symbol: edge.to_symbol,
                    occurrence_count: edge.occurrence_count,
                    ...(edge.kinds && edge.kinds.length > 0 ? { kinds: edge.kinds } : {}),
                    ...(edge.refers === false ? { refers: false } : {}),
                }]);
            });

            onGraphChange(
                {
                    nodes: nodes,
                    edges: edgeMap,
                    has_edges: (data.has_edges ?? []).map((he) => ({
                        id: `has-${he.parent}-${he.child}`,
                        parent: he.parent,
                        child: he.child,
                        // Instance-level containment lived here only for the
                        // client split, which the server now does.
                        parent_instance: '',
                        child_instance: '',
                    })),
                    objects: objects,
                    edges_truncated: new Set(data.edges_truncated ?? []),
                }
            );
            onAnswerSignChange?.(answerSign(data));
            onQueryRun?.(queryText);
            clearEditorErrorMarker(monacoRef.current, ed);
            const warningProblems = buildProblemsFromWarnings(data.warnings, queryText);
            onProblemsChange?.(warningProblems);
        } catch (error) {
            console.error('Failed to submit query', error);
            applyEditorErrorMarker(monacoRef.current, ed, 'Unable to submit query. Please try again.');
            onProblemsChange?.([buildProblem('Unable to submit query. Please try again.', 'error', defaultMarkerRange)]);
        }
    }, [onGraphChange, onProblemsChange, onQueryRun, onQueryExecuted, onAnswerSignChange]);

    const runQuery = useCallback((editorInstance?: MonacoEditor.ICodeEditor) => {
        const activeEditor = editorInstance ?? editorInstanceRef.current;
        if (!activeEditor) {
            return;
        }
        queryGraph(activeEditor);
    }, [queryGraph]);

    const handleEditorWillMount = (monacoInstance: Monaco) => {
        monacoRef.current = monacoInstance;
        monacoInstance.editor.addEditorAction({
            id: 'submit-query',
            label: 'Submit Query',
            keybindings: [monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.Enter],
            run: runQuery
        });

        registerAskl(monacoInstance);
        void loadAsklLanguage(monacoInstance, fetchLanguage);
    };

    const handleEditorDidMount = useCallback((editorInstance: MonacoEditor.IStandaloneCodeEditor) => {
        editorInstanceRef.current = editorInstance;
        keepKeysInEditor(editorInstance);
        const cleanup = setupEditorTestApis(editorInstance);
        testCleanupRef.current = cleanup;
    }, []);

    useImperativeHandle(ref, () => ({
        revealRange(range: IRange) {
            if (!editorInstanceRef.current) {
                return;
            }

            editorInstanceRef.current.revealRangeInCenter(range);
            editorInstanceRef.current.setSelection(range);
            editorInstanceRef.current.focus();
        },
        getQuery() {
            return editorInstanceRef.current?.getValue() ?? queryRef.current;
        },
        setQuery(nextQuery: string) {
            queryRef.current = nextQuery;
            if (editorInstanceRef.current) {
                editorInstanceRef.current.setValue(nextQuery);
            }
        },
        runQuery() {
            runQuery();
        },
    }), [runQuery]);

    useEffect(() => {
        queryRef.current = query;
        if (!editorInstanceRef.current) {
            return;
        }
        const currentValue = editorInstanceRef.current.getValue();
        if (currentValue !== query) {
            editorInstanceRef.current.setValue(query);
        }
    }, [query]);

    useEffect(() => {
        return () => {
            if (testCleanupRef.current) {
                testCleanupRef.current();
                testCleanupRef.current = null;
            }
            editorInstanceRef.current = null;
        };
    }, []);

    return <Editor height="100%" defaultLanguage="askl" defaultValue={query} beforeMount={handleEditorWillMount} onMount={handleEditorDidMount} onChange={(value) => { if (value != null) writeLastQuery(value); }} />;
});
