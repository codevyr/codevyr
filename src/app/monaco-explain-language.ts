// Monaco language for the engine's explanation, shown in the IR tab.
// ID: 'askl-explain'
import type * as monaco from 'monaco-editor';
import { Legend, LegendEntry, OpenToken, meaningsAt, tapAt } from './lib/explanation';
import { registerLanguageOnce } from './lib/monaco_language';

export const EXPLAIN_LANGUAGE = 'askl-explain';

/**
 * The legend of the explanation each model shows. The hover provider is
 * registered once for the language, so it finds the legend by the model it
 * is asked about; the IR view sets it whenever its text changes.
 */
const legends = new WeakMap<monaco.editor.ITextModel, Legend>();

/** Give `model` the legend of the explanation it shows. */
export function setExplanationLegend(model: monaco.editor.ITextModel, legend: Legend) {
  legends.set(model, legend);
}

/** How a legend entry reads in a hover: the token, then its sentence. */
export function hoverText(entry: LegendEntry): string {
  return `\`${entry.token}\` ${entry.meaning}`;
}

/**
 * Register the explanation's language: light colouring (headings, values
 * `%n`/`Rk`, keys `k=`, the query's words in backticks) and a hover that
 * shows the legend's sentence for the token under the mouse. Registers once
 * per Monaco instance.
 */
export function registerExplain(m: typeof monaco) {
  registerLanguageOnce(m, { id: EXPLAIN_LANGUAGE }, () => registerExplainProviders(m));
}

function registerExplainProviders(m: typeof monaco) {
  m.languages.setMonarchTokensProvider(EXPLAIN_LANGUAGE, {
    tokenizer: {
      root: [
        [/^== .* ==$/, 'keyword'],
        // A heading: a label ending in `:` (`limits:`, `start of %1:`).
        [/^[a-z][a-z0-9_ %]*[a-z0-9]:(?= |$)/, 'keyword'],
        [/`(?:[^`]|``)*`/, 'string'],
        [/^R\d+(?= = )/, 'variable'],
        [/%\d+/, 'variable'],
        [/[a-z][a-z0-9_]*=/, 'attribute.name'],
        [/#[0-9a-f]+/, 'comment'],
        [/[a-z][a-z0-9_]*/, 'identifier'],
      ],
    },
  } as monaco.languages.IMonarchLanguage);

  m.languages.registerHoverProvider(EXPLAIN_LANGUAGE, {
    provideHover: (model, position) => {
      const legend = legends.get(model);
      if (!legend) return null;
      const line = position.lineNumber;
      const found = meaningsAt(model.getLinesContent(), line - 1, position.column - 1, legend);
      if (!found) return null;
      return {
        range: new m.Range(line, found.start + 1, line, found.end + 1),
        contents: found.meanings.map((entry) => ({ value: hoverText(entry) })),
      };
    },
  });
}

/** The part of Monaco's hover controller the taps use (`editor.contrib.contentHover`). */
interface ContentHover {
  readonly isHoverVisible: boolean;
}

/** How far a finger may move between down and up for a tap, in pixels. */
const TAP_SLOP = 10;

/**
 * Show a token's meaning on a tap, as the mouse shows it on hover: a tap on
 * a token that has a meaning opens Monaco's own hover on it (the same
 * content, from the same provider); a second tap on it, or a tap anywhere
 * else (the hover itself too), closes it (`tapAt`); a drag is not a tap (it
 * scrolls). Enter shows the meaning of the token at the cursor, so the
 * keyboard reaches it too; any other key closes it, as Monaco does. The
 * mouse is left alone. Returns what undoes it.
 */
export function attachTapMeanings(editor: monaco.editor.IStandaloneCodeEditor, m: typeof monaco): () => void {
  const node = editor.getDomNode();
  if (!node) {
    return () => {};
  }
  const doc = node.ownerDocument;
  const hover = () => editor.getContribution<monaco.editor.IEditorContribution & ContentHover>(
    'editor.contrib.contentHover',
  );
  const onHover = (target: EventTarget | null) =>
    target instanceof Element && target.closest('.monaco-hover') !== null;

  /** The token a tap opened, while its hover shows. */
  let open: OpenToken | null = null;
  /** The finger down: where, and what was open then. */
  let down: { x: number; y: number; open: OpenToken | null } | null = null;
  let disposed = false;

  const show = (token: OpenToken) => {
    editor.setPosition({ lineNumber: token.line + 1, column: token.start + 1 });
    editor.trigger('tap', 'editor.action.showHover', { focus: 'noAutoFocus' });
  };
  const hide = () => {
    open = null;
    editor.trigger('tap', 'editor.action.hideHover', null);
  };

  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    down = { x: e.clientX, y: e.clientY, open: hover()?.isHoverVisible ? open : null };
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || !down) return;
    const was = down;
    down = null;
    if (Math.abs(e.clientX - was.x) > TAP_SLOP || Math.abs(e.clientY - was.y) > TAP_SLOP) return;
    if (onHover(e.target) || !node.contains(e.target as Node)) {
      // A tap on the meaning, or outside the editor, closes the meaning.
      if (was.open) hide();
      return;
    }
    const model = editor.getModel();
    const legend = model && legends.get(model);
    const position = editor.getTargetAtClientPoint(e.clientX, e.clientY)?.position;
    const next =
      model && legend && position
        ? tapAt(model.getLinesContent(), position.lineNumber - 1, position.column - 1, legend, was.open)
        : null;
    // After the browser's own pointer events of the tap (a touch leaves the
    // editor when lifted, and Monaco hides its hover then).
    setTimeout(() => {
      if (disposed) return;
      if (next) {
        open = next;
        show(next);
      } else {
        hide();
      }
    }, 0);
  };
  doc.addEventListener('pointerdown', onDown, true);
  doc.addEventListener('pointerup', onUp, true);

  const enter = editor.addAction({
    id: 'askl-explain.showMeaning',
    label: 'Show the meaning of the token at the cursor',
    keybindings: [m.KeyCode.Enter],
    run: () => editor.trigger('keyboard', 'editor.action.showHover', { focus: 'noAutoFocus' }),
  });

  return () => {
    disposed = true;
    doc.removeEventListener('pointerdown', onDown, true);
    doc.removeEventListener('pointerup', onUp, true);
    enter.dispose();
  };
}
