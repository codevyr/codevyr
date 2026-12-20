import { registerLanguageOnce } from './lib/monaco_language';

const languageId = 'makefile';

/** Give `monaco` the Makefile language, once per Monaco instance. */
export function registerMakefile(monaco: typeof import('monaco-editor')) {
  registerLanguageOnce(
    monaco,
    {
      id: languageId,
      extensions: ['.mk', '.mak'],
      filenames: ['Makefile', 'makefile', 'GNUmakefile'],
      aliases: ['Makefile', 'make'],
    },
    () => registerMakefileProviders(monaco),
  );
}

function registerMakefileProviders(monaco: typeof import('monaco-editor')) {
  monaco.languages.setLanguageConfiguration(languageId, {
    comments: {
      lineComment: '#',
    },
    brackets: [
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
    ],
  });

  monaco.languages.setMonarchTokensProvider(languageId, {
    defaultToken: '',
    tokenizer: {
      root: [
        [/^\s*#.*$/, 'comment'],
        [/^\t.+$/, 'string'],
        [/^[^:=\s]+(?=\s*:)/, 'type.identifier'],
        [/\$\(.*?\)/, 'variable'],
        [/\${.*?}/, 'variable'],
        [/".*?"/, 'string'],
        [/'.*?'/, 'string'],
        [/[=:+?]/, 'operator'],
      ],
    },
  });
}
