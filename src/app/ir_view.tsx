'use client';

import { useEffect, useState } from 'react';
import { ExplainSections, fetchQueryExplanation } from './askld';
import { readExplanation } from './lib/explanation';
import { MarkdownView } from './markdown_report';

export interface IrViewProps {
  /** The last executed query, failed or not (empty before the first run). */
  query: string;
}

/** A completed fetch, tagged with the query/sections it was fetched for. */
interface Explained {
  query: string;
  sections: ExplainSections;
  content: string;
  error: string;
}

/**
 * Shows the engine's IR for the last executed query: the IR part of its
 * explanation (`format=explain&sections=ir`, computed from the query
 * without running it), or with Detail set to IR and execution the whole
 * explanation (`sections=all`). Fetches lazily when mounted and whenever
 * the query or the detail changes. A query that failed is explained too:
 * its IR, and under IR and execution the execution as far as the engine
 * got, then the error.
 */
export function IrView({ query }: IrViewProps) {
  const [sections, setSections] = useState<ExplainSections>('ir');
  const [explained, setExplained] = useState<Explained | null>(null);

  const hasQuery = query.trim().length > 0;

  useEffect(() => {
    if (!hasQuery) {
      return;
    }

    let cancelled = false;
    fetchQueryExplanation(query, sections)
      .then(async (res) => {
        const text = await res.text();
        if (cancelled) return;
        setExplained({ query, sections, ...readExplanation(res.ok, res.status, text) });
      })
      .catch((err: unknown) => {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setExplained({ query, sections, content: '', error: String(err) });
      });

    return () => {
      cancelled = true;
    };
  }, [query, sections, hasQuery]);

  // Loading is derived from whether the stored answer matches the current
  // inputs, as in the Report tab.
  const current =
    explained && explained.query === query && explained.sections === sections ? explained : null;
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
      <div className="relative min-h-0 flex-1" data-testid="ir-view">
        {!hasQuery && (
          <div className="p-6 text-sm text-muted">Run a query to see its IR.</div>
        )}
        {loading && (
          <div className="p-4 text-sm text-muted">Explaining query…</div>
        )}
        {current && current.error && (
          <pre className="whitespace-pre-wrap p-4 text-sm text-red-600">{current.error}</pre>
        )}
        {current && !current.error && <MarkdownView content={current.content} language="plaintext" />}
      </div>
    </div>
  );
}
