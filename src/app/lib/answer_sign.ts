import { warningMessage, type WarningDiagnostic } from './warnings';

/**
 * What a `/query` answer says about itself being partial: `truncated` (a
 * statement had more symbols than its result budget, so the answer shows the
 * first of them), `incomplete` (a read stopped at its limit, and a warning
 * says in which statement), and the warnings. Only these fields are read.
 */
export interface AnswerFacts {
  truncated?: boolean;
  incomplete?: boolean;
  warnings?: Array<WarningDiagnostic & { line_col?: unknown }>;
}

/**
 * The sign the graph view shows over a partial answer: the engine's own
 * sentence when the answer carries the one sentence the Report lists, else
 * how many the Report lists. The result budget's sentence is rendered by the
 * engine into the Report only (the JSON answer carries just `truncated`), so
 * an answer cut by its budget always shows the count.
 */
export type AnswerSign =
  | { kind: 'message'; text: string }
  | { kind: 'count'; count: number };

/** The line the Report prints after a warning: the start of its span. */
function warningLine(lineCol: unknown): number | null {
  if (lineCol && typeof lineCol === 'object' && 'Span' in lineCol) {
    const span = (lineCol as { Span: unknown }).Span;
    if (Array.isArray(span) && Array.isArray(span[0]) && typeof span[0][0] === 'number') {
      return span[0][0];
    }
  }
  return null;
}

/**
 * Decide whether the answer is partial and what to say. A whole answer (not
 * truncated, not incomplete) gets no sign, whatever it warns about: those
 * warnings are the Problems tab's. Pure, for testing.
 *
 * The count is the number of bullets under the Report's `# Warnings`: one for
 * the result budget when `truncated`, then the warnings, a sentence said
 * twice on one line counted once.
 */
export function answerSign(facts: AnswerFacts): AnswerSign | null {
  const truncated = facts.truncated === true;
  if (!truncated && facts.incomplete !== true) {
    return null;
  }
  const said = new Map<string, string>();
  for (const warning of facts.warnings ?? []) {
    const text = warningMessage(warning);
    said.set(`${text}\u0000${warningLine(warning.line_col) ?? ''}`, text);
  }
  if (!truncated && said.size === 1) {
    return { kind: 'message', text: Array.from(said.values())[0] };
  }
  return { kind: 'count', count: said.size + (truncated ? 1 : 0) };
}

/** The sign's text. */
export function answerSignLabel(sign: AnswerSign): string {
  if (sign.kind === 'message') {
    return sign.text;
  }
  return `Partial answer: ${sign.count} warning${sign.count === 1 ? '' : 's'} in the Report`;
}
