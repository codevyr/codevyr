// Monaco language for the engine's explanation, shown in the IR tab.
// ID: 'askl-explain'
import type * as monaco from 'monaco-editor';
import { Legend, LegendEntry, meaningsAt } from './lib/explanation';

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
  if (m.languages.getLanguages().some((language) => language.id === EXPLAIN_LANGUAGE)) {
    return;
  }
  m.languages.register({ id: EXPLAIN_LANGUAGE });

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
