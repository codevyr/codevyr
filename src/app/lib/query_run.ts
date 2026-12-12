/**
 * One run of a query: the text that ran and the run's number. Two runs of
 * the same text are two runs (the index or the server may have changed in
 * between, or Run was pressed twice), so a tab that shows an answer to the
 * last run is keyed by the run, never by its text: React compares the value
 * with Object.is, in setState and in an effect's dependencies, and the same
 * string is no change.
 */
export interface QueryRun {
  readonly text: string;
  readonly id: number;
}

/** Before the first run. */
export const NO_RUN: QueryRun = Object.freeze({ text: '', id: 0 });

/** The run after `previous`, of `text`. */
export function nextRun(previous: QueryRun, text: string): QueryRun {
  return { text, id: previous.id + 1 };
}
