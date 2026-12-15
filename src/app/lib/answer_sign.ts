import { warningMessage, type WarningDiagnostic } from './warnings';

/**
 * What a `/query` answer says about itself being partial: `truncated` (a
 * statement had more symbols than its result budget, so the answer shows the
 * first of them), `incomplete` (a read stopped at its limit), and the
 * warnings, where the engine says each of the two in a sentence at the
 * statement it is about. Only these fields are read.
 */
export interface AnswerFacts {
  truncated?: boolean;
  incomplete?: boolean;
  warnings?: Array<WarningDiagnostic & { line_col?: unknown }>;
}

/**
 * The sign the graph view shows over a partial answer: the engine's own
 * sentence when the answer carries one, else how many the Report lists.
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
 * The count is the number of bullets under the Report's `# Warnings`: the
 * warnings, a sentence said twice on one line counted once. The engine says
 * a sentence for every cut, so a partial answer without one has nothing to
 * show.
 */
export function answerSign(facts: AnswerFacts): AnswerSign | null {
  if (facts.truncated !== true && facts.incomplete !== true) {
    return null;
  }
  const said = new Map<string, string>();
  for (const warning of facts.warnings ?? []) {
    const text = warningMessage(warning);
    said.set(`${text}\u0000${warningLine(warning.line_col) ?? ''}`, text);
  }
  if (said.size === 0) {
    return null;
  }
  if (said.size === 1) {
    return { kind: 'message', text: Array.from(said.values())[0] };
  }
  return { kind: 'count', count: said.size };
}

/** The sign's text. */
export function answerSignLabel(sign: AnswerSign): string {
  if (sign.kind === 'message') {
    return sign.text;
  }
  return `Partial answer: ${sign.count} warning${sign.count === 1 ? '' : 's'} in the Report`;
}
