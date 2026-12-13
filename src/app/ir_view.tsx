'use client';

import { useEffect, useMemo, useState } from 'react';
import type * as monaco from 'monaco-editor';
import { ExplainSections, fetchQueryExplanation } from './askld';
import { readExplanation, splitLegend } from './lib/explanation';
import { MarkdownView } from './markdown_report';
import type { QueryRun } from './lib/query_run';
import {
  EXPLAIN_LANGUAGE,
  attachTapMeanings,
  registerExplain,
  setExplanationLegend,
} from './monaco-explain-language';

export interface IrViewProps {
  /** The last run the engine answered, failed or not (`NO_RUN` before the first). */
  run: QueryRun;
}

/** A completed fetch, tagged with the run/sections it was fetched for. */
interface Explained {
  run: QueryRun;
  sections: ExplainSections;
  content: string;
  error: string;
}

/**
 * Shows the engine's IR for the last executed query: the IR part of its
 * explanation (`format=explain&sections=ir`, computed from the query
 * without running it), or with Detail set to IR and execution the whole
 * explanation (`sections=all`). Fetches lazily when mounted and whenever
 * the run or the detail changes: a run of the same text again is asked
 * again (the index or the server may have changed). A query that failed
 * is explained too: its IR, and under IR and execution the execution as
 * far as the engine got, then the error. The engine ends the explanation with its legend
 * (`legend=true`): the tab shows the text without it, and the legend's
 * sentence of a token on hover.
 */
export function IrView({ run }: IrViewProps) {
  const [sections, setSections] = useState<ExplainSections>('ir');
  const [explained, setExplained] = useState<Explained | null>(null);

  const hasQuery = run.text.trim().length > 0;

  useEffect(() => {
    if (!hasQuery) {
      return;
    }

    let cancelled = false;
    fetchQueryExplanation(run.text, sections)
      .then(async (res) => {
        const text = await res.text();
        if (cancelled) return;
        setExplained({ run, sections, ...readExplanation(res.ok, res.status, text) });
      })
      .catch((err: unknown) => {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setExplained({ run, sections, content: '', error: String(err) });
      });

    return () => {
      cancelled = true;
    };
  }, [run, sections, hasQuery]);

  // Loading is derived from whether the stored answer matches the current
  // inputs, as in the Report tab.
  const current =
    explained && explained.run === run && explained.sections === sections ? explained : null;
  const loading = hasQuery && !current;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-gray-200 p-2 text-sm">
        <label htmlFor="ir-sections" className="text-muted">Detail</label>
        <select
          id="ir-sections"
          className="rounded-sm border border-gray-300 px-1 py-0.5 text-sm"
          value={sections}
          onChange={(e) => setSections(e.target.value as ExplainSections)}
        >
          <option value="ir">IR</option>
          <option value="all">IR and execution</option>
        </select>
      </div>
      <div className="ir-explanation relative min-h-0 flex-1" data-testid="ir-view">
        {!hasQuery && (
          <div className="p-6 text-sm text-muted">Run a query to see its IR.</div>
        )}
        {loading && (
          <div className="p-4 text-sm text-muted">Explaining query…</div>
        )}
        {current && current.error && (
          <pre className="whitespace-pre-wrap p-4 text-sm text-red-600">{current.error}</pre>
        )}
        {current && !current.error && <ExplanationText content={current.content} />}
      </div>
    </div>
  );
}

/** The editor and its Monaco, once mounted. */
interface Mounted {
  editor: monaco.editor.IStandaloneCodeEditor;
  m: typeof monaco;
}

/**
 * An explanation in the read-only editor, without its legend; hovering a
 * token, tapping it, or Enter on it shows its legend entries. The legend is
 * set on the editor's model, where the language's hover provider finds it.
 */
function ExplanationText({ content }: { content: string }) {
  const { text, legend } = useMemo(() => splitLegend(content), [content]);
  const [mounted, setMounted] = useState<Mounted | null>(null);
  const editor = mounted?.editor;

  useEffect(() => (mounted ? attachTapMeanings(mounted.editor, mounted.m) : undefined), [mounted]);

  useEffect(() => {
    // The hover is wider than the pane: let it overflow the pane's edges.
    editor?.updateOptions({ fixedOverflowWidgets: true });
    const model = editor?.getModel();
    if (model) {
      setExplanationLegend(model, legend);
    }
  }, [editor, legend]);

  return (
    <MarkdownView
      content={text}
      language={EXPLAIN_LANGUAGE}
      beforeMount={registerExplain}
      onMount={(editor, m) => setMounted({ editor, m })}
    />
  );
}
