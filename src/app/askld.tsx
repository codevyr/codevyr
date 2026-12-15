import { getRuntimeEnv } from './lib/runtime_env';

const runtimeEnv = getRuntimeEnv();

export const askldUrl =
  runtimeEnv?.NEXT_PUBLIC_ASKLD_URL ||
  process.env.NEXT_PUBLIC_ASKLD_URL ||
  'https://api.codevyr.com';

export interface ProjectSummary {
  id: string;
  project_name: string;
  root_path: string;
}

export interface ProjectDetails extends ProjectSummary {
  modules: number;
  file_count: number;
  symbol_count: number;
}

export type TreeNodeType = 'dir' | 'file';

export interface ProjectTreeNode {
  name?: string;
  path: string;
  node_type: TreeNodeType;
  has_children: boolean;
  file_id?: string | null;
  filetype?: string | null;
  compact_path?: string | null;
}

export interface ProjectTreeResponse {
  base_path?: string;
  nodes?: ProjectTreeNode[];
  expanded?: Record<string, ProjectTreeNode[]>;
}


let queryAbortController: AbortController | null = null;

/**
 * The parameters of the graph's `/query` request. Pure, for testing. The
 * interactive client asks for the skeleton: symbol relationships only.
 * Instances and call sites load per node/edge when opened.
 */
export function graphQueryParams(): URLSearchParams {
  return new URLSearchParams({ detail: 'skeleton' });
}

export function fetchQuery(query: string): Promise<Response> {
  if (queryAbortController) {
    queryAbortController.abort();
  }
  queryAbortController = new AbortController();
  return fetch(`${askldUrl}/query?${graphQueryParams().toString()}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain'
    },
    body: query,
    signal: queryAbortController.signal,
  });
}

/**
 * The language as the engine serves it (`GET /v1/language`): its words and
 * the editor's highlighting grammar (`loadAsklLanguage`).
 */
export function fetchLanguage(): Promise<Response> {
  return fetch(`${askldUrl}/v1/language`);
}

/** How much source rides along in the markdown report. */
export type Projection = 'names' | 'signature' | 'body';

/** Build the query string for a markdown query request. Pure, for testing. */
export function markdownQueryParams(projection: Projection): string {
  return new URLSearchParams({ format: 'markdown', projection }).toString();
}

let markdownAbortController: AbortController | null = null;

/**
 * Fetch the same markdown report the MCP renderer produces (backend-rendered,
 * one source of truth). Uses a separate abort controller so it never cancels
 * the main JSON query used by the graph view.
 */
export function fetchQueryMarkdown(query: string, projection: Projection): Promise<Response> {
  if (markdownAbortController) {
    markdownAbortController.abort();
  }
  markdownAbortController = new AbortController();
  return fetch(`${askldUrl}/query?${markdownQueryParams(projection)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain'
    },
    body: query,
    signal: markdownAbortController.signal,
  });
}

/**
 * Which parts of the engine's explanation to ask for: the IR part alone
 * (`== IR ==`, computed from the query without running it; a query that
 * does not parse or is refused is its error alone) or all of it, the IR and
 * the execution (and the error of a query that failed).
 */
export type ExplainSections = 'ir' | 'all';

/**
 * Build the query string for an explain request: the graph request's
 * parameters, so that the run explained is the run the graph came from,
 * with `format=explain`, the sections and `legend=true`: the explanation
 * ends with the meaning of every token it printed, which the IR tab shows
 * on hover. Pure, for testing.
 */
export function explainQueryParams(sections: ExplainSections): string {
  const params = graphQueryParams();
  params.set('format', 'explain');
  params.set('sections', sections);
  params.set('legend', 'true');
  return params.toString();
}

let explainAbortController: AbortController | null = null;

/**
 * Fetch the engine's explanation of a query (`format=explain`). Its own
 * abort controller, so it never cancels the graph query or the report.
 */
export function fetchQueryExplanation(query: string, sections: ExplainSections): Promise<Response> {
  if (explainAbortController) {
    explainAbortController.abort();
  }
  explainAbortController = new AbortController();
  return fetch(`${askldUrl}/query?${explainQueryParams(sections)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain'
    },
    body: query,
    signal: explainAbortController.signal,
  });
}

/** One row of a `kind=refs` references page (see askld A2). */
export interface SymbolReferenceRow {
  to_symbol: string;
  to_symbol_name: string;
  to_instance_id: string;
  from_instance_id: string;
  object_id: string;
  path: string;
  project_id: string | null;
  start_offset: number;
  end_offset: number;
}

export interface SymbolReferencesResponse {
  kind: string;
  rows: SymbolReferenceRow[];
  /** Opaque cursor for the next page; null when done. */
  next: string | null;
  /** Row count of this kind; read as `count`+ when `count_capped`. */
  count: number;
  count_capped: boolean;
}

/** Build the query string for a references page request. Pure, for testing. */
export function referencesQueryParams(after?: string | null, limit?: number): string {
  const params = new URLSearchParams();
  if (after) params.set('after', after);
  if (limit !== undefined) params.set('limit', String(limit));
  return params.toString();
}

let referencesAbortController: AbortController | null = null;

/**
 * Page the references out of a symbol the server reported as edge-truncated.
 * Separate abort controller: fetching more must never cancel the main graph
 * query (and a new main query aborts a stale fetch-more via a fresh call).
 */
export function fetchSymbolReferences(
  symbolId: string,
  after?: string | null,
  limit?: number,
): Promise<Response> {
  if (referencesAbortController) {
    referencesAbortController.abort();
  }
  referencesAbortController = new AbortController();
  const qs = referencesQueryParams(after, limit);
  const suffix = qs ? `?${qs}` : '';
  return fetch(`${askldUrl}/v1/symbol/${symbolId}/references${suffix}`, {
    method: 'GET',
    signal: referencesAbortController.signal,
  });
}

/** One row of an instances page (see askld B2). */
export interface SymbolInstancePageRowJson {
  id: string;
  instance_type: string;
  object_id: string;
  path: string;
  project_id: string | null;
  start_offset: number;
  end_offset: number;
}

export interface SymbolInstancesResponse {
  rows: SymbolInstancePageRowJson[];
  /** Instance-id cursor for the next page; null when done. */
  next: string | number | null;
  /** Exact instance count for the symbol. */
  total: number;
}

/**
 * Build the query string for an instances page request. Pure, for testing.
 *
 * `parent` scopes the listing to one containment context — the same symbol
 * can appear under several parents as separate nodes, and each must page
 * only its own instances.
 */
export function instancesQueryParams(
  after?: string | number | null,
  limit?: number,
  parent?: string | null,
): string {
  const params = new URLSearchParams();
  if (after !== undefined && after !== null) params.set('after', String(after));
  if (limit !== undefined) params.set('limit', String(limit));
  if (parent) params.set('parent', parent);
  return params.toString();
}

let instancesAbortController: AbortController | null = null;

/**
 * Page the instances of a symbol whose list the /query response truncated.
 * Own abort controller for the same reason as fetchSymbolReferences.
 */
export function fetchSymbolInstances(
  symbolId: string,
  after?: string | number | null,
  limit?: number,
  parent?: string | null,
): Promise<Response> {
  if (instancesAbortController) {
    instancesAbortController.abort();
  }
  instancesAbortController = new AbortController();
  const qs = instancesQueryParams(after, limit, parent);
  const suffix = qs ? `?${qs}` : '';
  return fetch(`${askldUrl}/v1/symbol/${symbolId}/instances${suffix}`, {
    method: 'GET',
    signal: instancesAbortController.signal,
  });
}

/**
 * One place in the code that made a relation so, and how many there are: the
 * store `.read = bt_bmc_read`, the invocation `DEFINE_MUTEX(lock)`, in Go the
 * expression handed over where the interface was expected.
 */
export interface OccurrenceWitnessJson {
  object_id: string;
  path: string;
  start_offset: number;
  end_offset: number;
  /** How many places made the relation; this is the first in file order. */
  sites: number;
}

/**
 * One occurrence of an edge (see /v1/edge/{from}/{to}/occurrences).
 *
 * `object_id`, `path` and the offsets are where the ROW lies, which for a
 * relation (`declares`, `holds`) is the declaration of its source and not
 * where it happened.  Nothing shows an occurrence from these fields: ask
 * `occurrencePlace` (lib/occurrence_place.ts).
 */
export interface EdgeOccurrenceRowJson {
  ref_id: string;
  from_instance_id: string;
  object_id: string;
  path: string;
  project_id: string | null;
  start_offset: number;
  end_offset: number;
  /** What THIS call site does to the target; absent when nothing is stated. */
  kinds?: string[];
  /** Where a relation happened; absent on a reference, and on a relation the index names no place for. */
  witness?: OccurrenceWitnessJson | null;
}

export interface EdgeOccurrencesResponse {
  rows: EdgeOccurrenceRowJson[];
  /** Opaque display-order cursor for the next page; null when done. */
  next: string | null;
}

let edgeOccurrencesAbortController: AbortController | null = null;

/**
 * Page the call sites of one edge. `/query` ships only the (from, to) pair and
 * a count; the call sites load when the edge is opened. Own abort controller
 * so it never cancels the main query or another detail fetch.
 */
export function fetchEdgeOccurrences(
  fromSymbol: string,
  toSymbol: string,
  after?: string | null,
  limit?: number,
): Promise<Response> {
  if (edgeOccurrencesAbortController) {
    edgeOccurrencesAbortController.abort();
  }
  edgeOccurrencesAbortController = new AbortController();
  const qs = instancesQueryParams(after, limit);
  const suffix = qs ? `?${qs}` : '';
  return fetch(
    `${askldUrl}/v1/edge/${fromSymbol}/${toSymbol}/occurrences${suffix}`,
    { method: 'GET', signal: edgeOccurrencesAbortController.signal },
  );
}

export function fetchProjects(): Promise<Response> {
  return fetch(`${askldUrl}/v1/index/projects`, {
    method: 'GET',
  });
}

export function fetchProjectDetails(projectId: string): Promise<Response> {
  return fetch(`${askldUrl}/v1/index/projects/${projectId}`, {
    method: 'GET',
  });
}

export function fetchProjectTree(projectId: string, path: string, expandPaths?: string[]): Promise<Response> {
  const params = new URLSearchParams();
  params.set('path', path);
  if (expandPaths && expandPaths.length > 0) {
    const uniquePaths = Array.from(new Set(expandPaths));
    uniquePaths.forEach((expandPath) => {
      params.append('expand[]', expandPath);
    });
  }
  return fetch(`${askldUrl}/v1/index/projects/${projectId}/tree?${params.toString()}`, {
    method: 'GET',
  });
}

export function fetchSourceByPath(
  projectId: string,
  path: string,
  startOffset?: number,
  endOffset?: number,
): Promise<Response> {
  const params = new URLSearchParams();
  params.set('path', path);
  if (startOffset !== undefined) {
    params.set('start_offset', String(startOffset));
  }
  if (endOffset !== undefined) {
    params.set('end_offset', String(endOffset));
  }
  return fetch(`${askldUrl}/v1/index/projects/${projectId}/source?${params.toString()}`, {
    method: 'GET',
  });
}

export function fetchSource(fileId: string, startOffset?: number, endOffset?: number): Promise<Response> {
  const params = new URLSearchParams();
  if (startOffset !== undefined) {
    params.set('start_offset', String(startOffset));
  }
  if (endOffset !== undefined) {
    params.set('end_offset', String(endOffset));
  }
  const query = params.toString();
  const suffix = query.length > 0 ? `?${query}` : '';
  return fetch(`${askldUrl}/source/${fileId}${suffix}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  });
}
