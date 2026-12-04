/**
 * Reading the engine's answer to a `format=explain` request.
 *
 * A query that failed or was refused is still explained: the answer has the
 * status the other formats give the error (400, 504, …) and the explanation
 * as its body: its IR, the execution as far as the engine got, and then
 * `error:`. That is text to show, not a failed request. Only a body that is
 * not an explanation (an unknown parameter, a response too large) or no body
 * at all is an error.
 */

/** How an explanation starts: the whole one, the IR part, or a refusal. */
const EXPLANATION_STARTS = ['askl explain\n', '== IR ==\n', 'error:\n'];

/** Whether a response body is an explanation. */
export function isExplanation(body: string): boolean {
  return EXPLANATION_STARTS.some((start) => body.startsWith(start));
}

/** What the IR tab shows for one response: the text, or an error. */
export interface ExplanationText {
  content: string;
  error: string;
}

/** The text to show for a response with `ok`, `status` and `body`. */
export function readExplanation(ok: boolean, status: number, body: string): ExplanationText {
  if ((ok && body.length > 0) || isExplanation(body)) {
    return { content: body, error: '' };
  }
  return { content: '', error: body || `Request failed (${status})` };
}
