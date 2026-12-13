// Monaco Editor language support for the user's Pest-based DSL
// ID: 'askl'
import * as monaco from 'monaco-editor';

/**
 * THE WORDS OF THE LANGUAGE, as the engine (askld) has them, one list per
 * place a word stands. The tokenizer's rules are built from these lists and
 * from nothing else, so a word the engine gains or drops is one line here
 * (and one in the test that lists them, `monaco-askl-language.test.ts`).
 */
export const ASKL_WORDS = {
    /**
     * The words a statement writes: the grammar's own (`askl.pest`:
     * `forced_kw`, `hide_kw`, `unhide_kw`, `any_kw`) and the builder's
     * (`verb/generic/mod.rs`, each word's `NAME`).
     */
    statement: [
        'func', 'file', 'mod', 'dir', 'type', 'data', 'macro', 'field', 'method', 'any',
        'all', 'quiet', 'some', 'symbol', 'context', 'limits', 'unnest', 'nested',
        'hide', 'unhide', 'forced', 'project', 'package', 'label', 'use',
        'loc', 'search', 'layer', 'ephemeral_symbol', 'ephemeral_instance', 'ephemeral_ref',
    ],
    /** Each says how its statement is reached from its parent (`Word::ALL`, `relationship.rs`). */
    relationship: ['has', 'refs', 'declares', 'holds', 'calls', 'writes', 'takes', 'reads'],
    /** Over tests (`or_kw`, `and_kw`, `not_kw`). Not verbs: a `(` after them is a group. */
    logical: ['or', 'and', 'not'],
    /** `union` between sources, `where` before the tests that filter a source (`union_kw`, `where_kw`). */
    source: ['union', 'where'],
    /** The kinds `any( … )` cancels (`build_any_kind`, `verb/hiding.rs`). */
    kind: ['type', 'project', 'package', 'relationship'],
    /** Argument literals (`boolean`). */
    literal: ['true', 'false'],
} as const satisfies Record<string, readonly string[]>;

/**
 * What the editor colours that is no word of the language: an argument of
 * `any( … )` (`relationship`) and the values `true` and `false`. Every other
 * word of `ASKL_WORDS` is offered by completion and explained on hover; the
 * test walks the lists, so a word added there without either fails it.
 */
export const NOT_WORDS = ['relationship', 'true', 'false'] as const;

/** The relationship words: each says how its statement is reached from its parent. */
const RELATIONSHIP_WORDS: readonly string[] = ASKL_WORDS.relationship;

/**
 * The type words but `any`, `field` and `method` (completed with a name):
 * what each selects (the docs' "Type Selectors" sections) and an example of
 * the bare word as a test, from the same section.
 */
const TYPE_WORDS: Record<string, { selects: string; bare: string }> = {
    func: { selects: 'Function symbols.', bare: 'file("/main.go") { func }' },
    type: { selects: 'Type symbols (structs, interfaces, type declarations).', bare: 'mod("net/http") { type }' },
    data: { selects: 'Data symbols (package-level variables and constants).', bare: 'mod("config") { data }' },
    macro: { selects: 'Macro symbols (C/C++ preprocessor `#define` directives).', bare: 'func("main") { macro }' },
    mod: { selects: 'Module/package symbols.', bare: 'mod("pkg") { func }' },
    file: { selects: 'File symbols.', bare: 'dir("/src") { file }' },
    dir: { selects: 'Directory symbols.', bare: 'dir("/") { file }' },
};

/** What a type word says it is in its completion: its selection, lower-cased, without the full stop. */
function typeWordDetail(word: string): string {
    const what = TYPE_WORDS[word].selects.replace(/\.$/, '');
    return `type word: ${what[0].toLowerCase()}${what.slice(1)}; bare, a test of its statement (\`{ ${word} }\`); ` +
        `with a name, a start (\`${word}("name")\`)`;
}

/** The hover of a type word: what it selects, then its two forms. */
function typeWordHover(word: string, selects: string, bare: string): string {
    return `${selects} Bare, it is a test of the statement it is written in, and no other: \`${bare}\`. ` +
        `With a name, it names a start: \`${word}("handler")\`. \`all where ${word}\` lists every one (budget-bounded).`;
}

/**
 * The hovers that are one title and one text, by word. The other words'
 * hovers are written out in the provider below.
 */
const WORD_HOVERS: Record<string, { title: string; text: string }> = {
    ...Object.fromEntries(
        Object.entries(TYPE_WORDS).map(([word, { selects, bare }]) => [
            word,
            {
                title: `**${word}** (type word)`,
                text:
                    typeWordHover(word, selects, bare) +
                    (word === 'type' ? ' In `any(type)`, the kind whose setting `any` cancels.' : ''),
            },
        ]),
    ),
    field: {
        title: '**field** (type word)',
        text:
            'Field symbols: struct members that act as function pointer dispatch points (C), or interface ' +
            'method signatures (Go); `method` is the same word. `field("read")` matches any field whose last ' +
            'component is read, `field("file_operations.read")` the one; bare, a test: ' +
            '`type("file_operations") { has field }`.',
    },
    method: {
        title: '**method** (type word)',
        text:
            'The same word as `field`: field symbols, struct members that act as dispatch points (C) or ' +
            'interface method signatures (Go): `method("Read")`.',
    },
    project: {
        title: '**project** (test)',
        text:
            'Keeps the symbols of one project: `project("myproject") "main" {}` is main from myproject, and what ' +
            'it relates to from any project; `context project("myproject"); "main" {}` is everything from ' +
            'myproject. Which projects a query sees at all is set by the request, not the query.',
    },
    package: {
        title: '**package** (test)',
        text:
            'Keeps only symbols strictly under a package path: `package("k8s.io/klog") "main" {}`. Written on a ' +
            'statement it filters that statement; on a `context` line every statement of its block; ' +
            '`hide(package(…))` leaves a package out.',
    },
    loc: {
        title: '**loc** (source)',
        text:
            'The code at one line, as a start: `loc("main.c", 42)` (the path matches as a suffix; the line is a ' +
            'bare integer from 1), `loc("main.c", 42, project="linux")`. `loc("drm_drv.c", 120) { func }` is what ' +
            'that line\'s code calls.',
    },
    search: {
        title: '**search** (source)',
        text:
            'The matches of a literal in the indexed source text, no regex: `search("TODO") where project("linux")`. ' +
            '`search(query, case="smart", whole_word=false, limit=500)`; the query has at least 3 characters, the ' +
            'limit holds per project. Search is literal, so join two with `union`: ' +
            '`search("kmalloc") union search("kzalloc")`.',
    },
    layer: {
        title: '**layer** (source)',
        text:
            'The symbols a layer literal makes: `layer { … }` builds rows from the `ephemeral_symbol`, ' +
            '`ephemeral_instance` and `ephemeral_ref` in its braces, for this query only: ' +
            '`layer { ephemeral_symbol(name="foo", project_id=1, symbol_type=1) }`.',
    },
    ephemeral_symbol: {
        title: '**ephemeral_symbol** (layer literal)',
        text:
            'Inside `layer { … }` only: a symbol on the query\'s own layer, ' +
            '`ephemeral_symbol(name="foo", project_id=1, symbol_type=1)`.',
    },
    ephemeral_instance: {
        title: '**ephemeral_instance** (layer literal)',
        text:
            'Inside `layer { … }` only: an instance of a symbol, ' +
            '`ephemeral_instance(symbol_id=1, object_id=1, start=100, end=200, instance_type=1)`; ' +
            '`symbol_id="@x"` makes one for each symbol an earlier statement\'s label `x` holds.',
    },
    ephemeral_ref: {
        title: '**ephemeral_ref** (layer literal)',
        text:
            'Inside `layer { … }` only: a reference from an object to a symbol, ' +
            '`ephemeral_ref(to_symbol=4, from_object=1, start=915, end=916)`.',
    },
    label: {
        title: '**label** (statement word)',
        text:
            '`label("name")`, or `@name` for short, labels the statement it is written on, for the statements ' +
            'after it to use: `@handlers "handler" {}; "main" { #handlers }`. A `context` line holds none.',
    },
    use: {
        title: '**use** (source)',
        text:
            '`use("name")`, or `#name` for short, is what the statement labelled `name` selected, a source: ' +
            '`"main" { use("handlers") }`, `#handlers where project("backend")`. Only the statements after the ' +
            'one that defines the label use it.',
    },
    not: {
        title: '**not** (operator)',
        text:
            'The test after it does not hold: `all where func and not g"test_*"`. It takes a test, never a ' +
            'source (`not #x` is an error), and binds tighter than `and` and `or`. Beside a name it is joined ' +
            'with `and`: `"main" and not "x"`.',
    },
};

/**
 * A rule's pattern for any of `words`, guarded by `\b` like the grammar's
 * `!XID_CONTINUE` (so `order` stays an identifier), then by `guard`.
 */
function anyWord(words: readonly string[], guard = ''): RegExp {
    return new RegExp(`(?:${words.join('|')})\\b${guard}`);
}

export function registerAskl(monaco: typeof import('monaco-editor')) {
    const languageId = 'askl';

    // 1) Register the language id
    monaco.languages.register({ id: languageId, extensions: ['.askl'], aliases: ['ASKL', 'askl'] });

    // 2) Language configuration (brackets, comments, auto-closing, folding)
    monaco.languages.setLanguageConfiguration(languageId, {
        comments: {
            lineComment: '//',
            blockComment: ['/*', '*/'],
        },
        brackets: [
            ['{', '}'],
            ['[', ']'],
            ['(', ')'],
        ],
        autoClosingPairs: [
            { open: '"', close: '"' },
            { open: '{', close: '}' },
            { open: '(', close: ')' },
            { open: '[', close: ']' },
        ],
        surroundingPairs: [
            { open: '"', close: '"' },
            { open: '{', close: '}' },
            { open: '(', close: ')' },
            { open: '[', close: ']' },
        ],
        folding: {
            markers: {
                start: /^\s*\{\s*$/,
                end: /^\s*\}\s*$/,
            },
        },
        wordPattern: /(-?\d*\.\d\w*)|(@[A-Za-z_]\w*)|(\#[A-Za-z_]\w*)|([^\`~!@#\$%\^&*\(\)\-=\+\[\{\]\}\\\|;:'",\.<>\/?\s]+)/g,
    });

    // 3) Monarch tokenizer
    // Note: JavaScript regex lacks full Unicode XID support. If you need full XID_START/XID_CONTINUE,
    // consider expanding `identStart/identContinue` using \p{ID_Start}/\p{ID_Continue} and a runtime that supports it.
    const identStart = /[A-Za-z_]/;
    const identContinue = /[A-Za-z0-9_]/;

    monaco.languages.setMonarchTokensProvider(languageId, {
        defaultToken: 'text',
        tokenPostfix: '.askl',

        // Brackets
        brackets: [
            { open: '{', close: '}', token: 'delimiter.bracket' },
            { open: '(', close: ')', token: 'delimiter.parenthesis' },
            { open: '[', close: ']', token: 'delimiter.array' },
        ],

        // Escapes (keep minimal; grammar doesn't define escapes, but highlighting won't hurt)
        escapes: /\\(?:[\\\"nrt])/,

        // Regex pieces
        ident: new RegExp(`${identStart.source}${identContinue.source}*`),

        // Root state
        tokenizer: {
            root: [
                // Whitespace
                { include: '@whitespace' },

                // Comments: // ... and /* ... */
                [/\/\/.*$/, 'comment'],
                [/\/\*/, 'comment', '@comment'],

                // Delimiters & operators
                [/\{/, 'delimiter.bracket', '@pushScope'],
                [/\}/, 'delimiter.bracket'],
                [/\(/, 'delimiter.parenthesis'],
                [/\)/, 'delimiter.parenthesis'],
                [/[,;=]/, 'delimiter'],

                // Typed string prefixes glued to the opening quote: g"..." is
                // a glob pattern; re"..." is reserved; anything else is
                // rejected by the parser. Must precede the verb-name rule so
                // e.g. file"..." highlights as an invalid prefix, not a verb.
                [/g(?=\")/, 'type'],
                [/[a-zA-Z]+(?=\")/, 'invalid'],

                // Plain filter / quoted_string: "..."
                [/\"/, { token: 'string.quote', bracket: '@open', next: '@string' }],

                // Label shortcut: @ident
                [/@[a-zA-Z_]\w*/, { token: 'keyword', next: '@maybeCall' }],

                // Use shortcut: #ident
                [/#[a-zA-Z_]\w*/, { token: 'keyword', next: '@maybeCall' }],

                // Boolean operators over predicate verbs (guarded by \b like
                // the grammar's !XID_CONTINUE, so `order` stays an ident),
                // `union` between sources, and `where` before the tests that
                // filter a source. Not verbs: a `(` after them is a group.
                [anyWord([...ASKL_WORDS.logical, ...ASKL_WORDS.source]), 'keyword.operator'],

                // The words of a statement (without @)
                [anyWord([...ASKL_WORDS.statement, ...ASKL_WORDS.relationship]), {
                    token: 'keyword', next: '@maybeCall',
                }],

                // Generic identifier (could be a bareword)
                [/@ident/, 'identifier'],
            ],

            // Handle nested scopes for better folding/highlighting of blocks
            pushScope: [
                // Enter a block, and keep tokenizing like root; pop when a matching '}' is found
                { include: 'root' },
                [/\}/, 'delimiter.bracket', '@pop'],
            ],

            // After a @verb: maybe arguments in parens
            maybeCall: [
                { include: '@whitespace' },
                [/\(/, 'delimiter.parenthesis', '@inCall'],
                // No arguments, go back to root
                ['', '', '@pop'],
            ],

            // Inside ( ... ) for verb_arguments (positional, named, or both),
            // and the bare words of `forced(calls and writes)`
            inCall: [
                { include: '@whitespace' },
                [anyWord(ASKL_WORDS.logical), 'keyword.operator'],
                [anyWord(ASKL_WORDS.relationship, '(?!\\s*=)'), 'keyword'],
                // The kind in `any(type)`: a bare word, never a verb with
                // its own arguments (`package("x")` inside `hide( … )`).
                [anyWord(ASKL_WORDS.kind, '(?!\\s*[=(])'), 'keyword'],
                // Named argument: ident = <value>
                [/@ident(?=\s*=)/, 'variable', '@namedArg'],
                // Booleans before the generic ident rule, and guarded by \b
                // like the grammar's !XID_CONTINUE, so `trueish` is not a
                // keyword followed by junk.
                [anyWord(ASKL_WORDS.literal), 'keyword'],
                // 64-bit integer literal, optional sign
                [/-?\d+/, 'number'],
                // Typed string prefixes: g"..." glob, others invalid
                [/g(?=\")/, 'type'],
                [/[a-zA-Z]+(?=\")/, 'invalid'],
                // Positional argument: quoted string
                [/\"/, { token: 'string.quote', next: '@string' }],
                [/[,]/, 'delimiter'],
                [/\)/, 'delimiter.parenthesis', '@pop'],
            ],

            namedArg: [
                { include: '@whitespace' },
                [/=/, 'delimiter'],
                { include: '@whitespace' },
                // Primitive literals (see inCall)
                [anyWord(ASKL_WORDS.literal), { token: 'keyword', next: '@pop' }],
                [/-?\d+/, { token: 'number', next: '@pop' }],
                // Typed string prefixes: g"..." glob, others invalid
                [/g(?=\")/, 'type'],
                [/[a-zA-Z]+(?=\")/, 'invalid'],
                [/\"/, { token: 'string.quote', next: '@string', nextEmbedded: '' }],
                // After string, return to inCall
                ['', '', '@pop'],
            ],

            // Standard string (plain_filter, quoted_string)
            string: [
                [/[^\\\"]+/, 'string'],
                [/@escapes/, 'string.escape'],
                [/\"/, { token: 'string.quote', bracket: '@close', next: '@pop' }],
            ],

            comment: [
                [/[^\*]+/, 'comment'],
                [/\*\//, 'comment', '@pop'],
                [/\*/, 'comment']
            ],

            whitespace: [
                [/\s+/, 'white'],
            ],

            // Recognize generic identifiers
            ident: [
                [/@ident/, 'identifier']
            ],
        },
    } as monaco.languages.IMonarchLanguage);

    // 4) Basic autocomplete / snippets
    monaco.languages.registerCompletionItemProvider(languageId, {
        triggerCharacters: ['@', '"', '{', '#'],
        provideCompletionItems: (model, position) => {
            const word = model.getWordUntilPosition(position);
            const range = new monaco.Range(
                position.lineNumber,
                word.startColumn,
                position.lineNumber,
                word.endColumn
            );

            const suggestions: monaco.languages.CompletionItem[] = [
                {
                    label: 'package',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'package("${1:path}")',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'filter: symbols under a package path',
                    range: range,
                },
                {
                    label: 'or',
                    kind: monaco.languages.CompletionItemKind.Operator,
                    insertText: 'or ',
                    detail: 'operator: either holds; joins expressions of any kinds (`"a" or "b"`, `"main" or func`)',
                    range: range,
                },
                {
                    label: 'and',
                    kind: monaco.languages.CompletionItemKind.Operator,
                    insertText: 'and ',
                    detail: 'operator: both hold, as different kinds side by side do (binds tighter than `or`)',
                    range: range,
                },
                {
                    label: 'not',
                    kind: monaco.languages.CompletionItemKind.Operator,
                    insertText: 'not ',
                    detail: 'operator: exclude (beside a name, join with `and`: `"main" and not "len"`)',
                    range: range,
                },
                {
                    label: 'where',
                    kind: monaco.languages.CompletionItemKind.Operator,
                    insertText: 'where ',
                    detail: 'after a source: the tests that filter it (`#x where func`, `search("TODO") where project("linux")`)',
                    range: range,
                },
                {
                    label: 'union',
                    kind: monaco.languages.CompletionItemKind.Operator,
                    insertText: 'union ',
                    detail: 'joins sources: the rows of either (`#x union #y`, `search("a") union search("b")`)',
                    range: range,
                },
                {
                    label: 'all',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: 'all where ${1:func}',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'source: the whole index, top level only; `all where func` is every function (budget-bounded)',
                    range: range,
                },
                {
                    label: 'quiet',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: 'quiet @${1:name} ',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'in front of a top-level statement: computed (its labels too), not drawn',
                    range: range,
                },
                {
                    label: 'some',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: 'some ',
                    detail: 'in front of a statement in braces: makes the statement required, whatever it names (`"main" { some writes data }`)',
                    range: range,
                },
                {
                    label: 'context',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: 'context ${1:project("name")}',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'a line whose words hold for every statement of its block (at the top level, the whole query), wherever it stands',
                    range: range,
                },
                {
                    label: 'hide',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'hide(${1:package("name")})',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'leave out what it selects, before anything is selected: on a statement, there; on a `context` line, in every statement of its block; hidings add up',
                    range: range,
                },
                {
                    label: 'unhide',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: 'unhide',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'show again everything hidden before it: on a statement, for it alone (`"Sprintf" unhide`); on a `context` line, for its block',
                    range: range,
                },
                {
                    label: 'unhide( … )',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'unhide(${1:package("name")})',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'show again what it selects of what is hidden before it; the last hiding word that covers a symbol decides; never selects',
                    range: range,
                },
                {
                    label: 'any(kind)',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'any(${1|type,project,package,relationship|})',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'cancel the setting of a kind that a `context` line holds: on a `context` line for its block, on a statement for it alone',
                    range: range,
                },
                {
                    label: 'project',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'project("${1:name}")',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'test: the symbols of one project; on a `context` line, every statement of its block',
                    range: range,
                },
                {
                    label: 'label',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'label("${1:name}")',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'statement word: labels the statement for the statements after it (`@name` for short)',
                    range: range,
                },
                {
                    label: 'use',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'use("${1:name}")',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'source: what a labelled statement selected (filter it with `where`)',
                    range: range,
                },
                {
                    label: '@name — label shortcut',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: '@${1:name}',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'shortcut for label("name")',
                    range: range,
                },
                {
                    label: '#name — use shortcut',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: '#${1:name}',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'shortcut for use("name"); a source, filtered with `where`',
                    range: range,
                },
                {
                    label: 'forced',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: 'forced "${1:name}"',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'statement word: draw the line from the parent yourself; the line requires nothing; no relationship word beside it (say what the line states in `forced( … )`)',
                    range: range,
                },
                {
                    label: 'forced(calls)',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: 'forced(${1:calls}) "${2:name}"',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'statement word: a drawn line that states calls (words joined with `and`)',
                    range: range,
                },
                {
                    label: 'g"pattern" — glob string',
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: 'g"${1:pattern*}"',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'glob pattern: * matches any run of characters; smart case',
                    range: range,
                },
                {
                    label: 'field',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'field("${1:name}")',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'selector: struct field / dispatch point',
                    range: range,
                },
                {
                    label: 'method',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'method("${1:name}")',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'selector: interface method (alias for field)',
                    range: range,
                },
                {
                    label: 'has',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'has',
                    detail: 'relationship: how this statement is reached from its parent: the parent contains it (`▸`)',
                    range: range,
                },
                {
                    label: 'refs',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'refs',
                    detail: 'relationship: how this statement is reached from its parent: an ordinary reference (`→`)',
                    range: range,
                },
                {
                    label: 'declares',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'declares',
                    detail: 'relationship: how this statement is reached from its parent: a macro invocation declared it (`↦`)',
                    range: range,
                },
                {
                    label: 'holds',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'holds',
                    detail: 'relationship: how this statement is reached from its parent: a slot holds it (`⇢`)',
                    range: range,
                },
                {
                    label: 'calls',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'calls',
                    detail: 'relationship: how this statement is reached from its parent: `refs` narrowed to references that call',
                    range: range,
                },
                {
                    label: 'writes',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'writes',
                    detail: 'relationship: how this statement is reached from its parent: `refs` narrowed to references that assign',
                    range: range,
                },
                {
                    label: 'takes',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'takes',
                    detail: 'relationship: how this statement is reached from its parent: `refs` narrowed to references that take the value or address',
                    range: range,
                },
                {
                    label: 'reads',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'reads',
                    detail: 'relationship: how this statement is reached from its parent: `takes`, as it reads for data and fields',
                    range: range,
                },
                {
                    label: 'unnest',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'unnest',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'modifier: folded symbols take part in a statement that names nothing, optional or between two names (never changes what a relationship means)',
                    range: range,
                },
                {
                    label: 'nested',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'nested',
                    detail: 'modifier: exactly one structural level, folded or not: `file("main.c") { nested }` is the file\'s own declarations',
                    range: range,
                },
                {
                    label: 'symbol',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'symbol',
                    detail: 'modifier: the statement stands for symbols, not instances: its braces may hold of any instance of a symbol (`has func("vfs_read") symbol { … }`)',
                    range: range,
                },
                {
                    label: 'limits',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'limits(symbols=${1:300})',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'limits(symbols=N, listing=M): this statement\'s own limits (symbols drawn; rows per node listing); `0` means unlimited',
                    range: range,
                },
                {
                    label: 'any("name")',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'any("${1:name}")',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'the name at every type',
                    range: range,
                },
                {
                    label: 'scope',
                    kind: monaco.languages.CompletionItemKind.Snippet,
                    insertText: '{\n\t$0\n}',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'scope block',
                    range: range,
                },
                {
                    label: 'loc',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'loc("${1:file}", ${2:1})',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'source: synthetic anchor for a source location',
                    range: range,
                },
                {
                    label: 'search',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'search("${1:query}")',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'source: full-text search over indexed source content (literal, no regex); join with `union`',
                    range: range,
                },
                {
                    label: 'layer',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'layer { ${1:ephemeral_symbol(name="foo", project_id=1, symbol_type=1)} }',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'source: the symbols a layer literal makes, for this query only (`ephemeral_symbol`, `ephemeral_instance`, `ephemeral_ref`)',
                    range: range,
                },
                {
                    label: 'ephemeral_symbol',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'ephemeral_symbol(name="${1:foo}", project_id=${2:1}, symbol_type=${3:1})',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'layer literal, inside `layer { … }` only: a symbol on the query\'s own layer',
                    range: range,
                },
                {
                    label: 'ephemeral_instance',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText:
                        'ephemeral_instance(symbol_id=${1:1}, object_id=${2:1}, start=${3:100}, end=${4:200}, instance_type=${5:1})',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'layer literal, inside `layer { … }` only: an instance of a symbol',
                    range: range,
                },
                {
                    label: 'ephemeral_ref',
                    kind: monaco.languages.CompletionItemKind.Function,
                    insertText: 'ephemeral_ref(to_symbol=${1:4}, from_object=${2:1}, start=${3:915}, end=${4:916})',
                    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                    detail: 'layer literal, inside `layer { … }` only: a reference from an object to a symbol',
                    range: range,
                },
                ...Object.keys(TYPE_WORDS).map((word) => ({
                    label: word,
                    kind: monaco.languages.CompletionItemKind.Keyword,
                    insertText: word,
                    detail: typeWordDetail(word),
                    range: range,
                })),
            ];

            return { suggestions };
        },
    });

    // 5) Simple hover provider for quick grammar hints
    monaco.languages.registerHoverProvider(languageId, {
        provideHover: (model, position) => {
            const word = model.getWordAtPosition(position);
            if (!word) return null;
            if (word.word.startsWith('@')) {
                return {
                    contents: [
                        { value: '**label shortcut**' },
                        { value: '`@name` is shorthand for `label("name")`' },
                    ],
                };
            }
            if (word.word.startsWith('#')) {
                return {
                    contents: [
                        { value: '**use shortcut**' },
                        { value: '`#name` is shorthand for `use("name")`' },
                        {
                            value:
                                'A source: filter it with `where` (`#name where func`) and join it with `union` ' +
                                '(`#name union #other`).',
                        },
                    ],
                };
            }
            if (word.word === 'or' || word.word === 'and') {
                return {
                    contents: [
                        { value: `**${word.word}** (operator)` },
                        {
                            value:
                                'A statement holds one expression of each kind (name, type, project, package, ' +
                                'relationship): two names side by side are an error, written `"a" or "b"` (either) ' +
                                'or `"a" and "b"` (both). Different kinds side by side mean `and`: `func "main"`. ' +
                                'A combination that can never match (`"a" and "b"`, `func and data`) is an error. ' +
                                '`and` and `or` join tests, never sources: `search("a") union search("b")`, `#x where func`.',
                        },
                    ],
                };
            }
            if (word.word === 'where') {
                return {
                    contents: [
                        { value: '**where** (after a source)' },
                        {
                            value:
                                'A source (`#x`, `search(…)`, `loc(…)`, `layer { }`, `all`) is followed by `where` and the ' +
                                'tests that filter it: `#x where func`, `#x where "a"` (the rows of x named a). The filter ends ' +
                                'at the first word that is not a test, so `"p" { #x where func calls }` works; a statement with no ' +
                                'source has no `where`. Where it meets `union`, use parentheses: `(#x union #y) where func`.',
                        },
                    ],
                };
            }
            if (RELATIONSHIP_WORDS.includes(word.word)) {
                return {
                    contents: [
                        { value: `**${word.word}** (relationship word)` },
                        {
                            value:
                                'Says how the statement it is written on is reached from its parent, wherever it stands ' +
                                'among its terms: `"vfs_read" { calls func }` is what vfs_read calls, `{ calls "kfree" }` ' +
                                'who calls kfree. Each child has its own word (`"a" { calls "b"; has "c" }`); a child ' +
                                'with none is reached by any of the four. A word on a top-level statement is an error: ' +
                                'it has no parent. Words join with `or`: `calls or holds`.',
                        },
                    ],
                };
            }
            if (word.word === 'union') {
                return {
                    contents: [
                        { value: '**union** (joins sources)' },
                        {
                            value:
                                'The rows of either source: `#x union #y`, `search("a") union search("b")`. ' +
                                'To filter a union, put it in parentheses: `(#x union #y) where func`.',
                        },
                    ],
                };
            }
            if (word.word === 'all') {
                return {
                    contents: [
                        { value: '**all** (source)' },
                        {
                            value:
                                'The whole index, at top level only, filtered with `where`: `all where func` is every ' +
                                'function (budget-bounded). A statement in braces writes its tests alone: `"p" { func }`.',
                        },
                    ],
                };
            }
            if (word.word === 'context') {
                return {
                    contents: [
                        { value: '**context** (a line of its own)' },
                        {
                            value:
                                'Its words hold for every statement of its block, at every depth, wherever the line ' +
                                'stands: at the top level the whole query, in braces the statements of the braces ' +
                                'and not their owner: `context project("kueue") hide(package("fmt"))`, ' +
                                '`"main" { context calls; { } }`. One setting of each kind (type, project, package, ' +
                                'relationship, limit): two lines of one kind in one block are an error, ' +
                                '`project("a") or project("b")` is one setting. A nearer line, or a statement\'s own ' +
                                'word, replaces a farther one of its kind. No names, sources, labels, braces or `not` ' +
                                'on the line.',
                        },
                    ],
                };
            }
            if (word.word === 'hide') {
                return {
                    contents: [
                        { value: '**hide**' },
                        {
                            value:
                                'Leaves out what its tests select: on a statement, for that statement only ' +
                                '(`"main" hide(package("fmt"))`); on a `context` line, for every statement of its ' +
                                'block (`context hide(package("fmt") or package("k8s.io/klog"))`). Hidings add up; ' +
                                'a second `hide` never replaces the first. Hiding comes before selecting: what is ' +
                                'hidden is not found, even by its name; `unhide` shows it again.',
                        },
                    ],
                };
            }
            if (word.word === 'any') {
                return {
                    contents: [
                        { value: '**any**' },
                        {
                            value:
                                'With a name, that name at every type: `any("ioctl")`. With a kind, the setting of ' +
                                'that kind cancelled: `context any(type)` gives a block every type again, ' +
                                '`any(project)`, `any(package)`, `any(relationship)` likewise; on a statement, for ' +
                                'that statement only.',
                        },
                    ],
                };
            }
            if (word.word === 'unhide') {
                return {
                    contents: [
                        { value: '**unhide**' },
                        {
                            value:
                                'Shows again what its tests select of what is hidden before it (by set: ' +
                                '`context unhide(package("k8s.io/klog"))` under a hidden `package("k8s.io")`); a ' +
                                'bare `unhide` shows everything again. On a statement, for that statement only ' +
                                '(`"Sprintf" unhide` finds a hidden Sprintf); on a `context` line, for every ' +
                                'statement of its block. Hiding words apply in order, and the last one that covers ' +
                                'a symbol decides: farther-out blocks first, then the lines of a block as written, ' +
                                'then the statement\'s own words. `context hide(package("os")) unhide(package("os"))` ' +
                                'shows os; `context unhide(package("os")) hide(package("os"))` hides it. It never ' +
                                'selects; with nothing hidden before it, it gets a notice.',
                        },
                    ],
                };
            }
            if (word.word === 'quiet') {
                return {
                    contents: [
                        { value: '**quiet** (in front of a top-level statement)' },
                        {
                            value:
                                'The statement is computed, its labels and braces too, but nothing of it is drawn: ' +
                                '`quiet @k func { "kmalloc" }; #k where project("linux")`.',
                        },
                    ],
                };
            }
            if (word.word === 'some') {
                return {
                    contents: [
                        { value: '**some** (in front of a statement in braces)' },
                        {
                            value:
                                'A child that names a start (a name, a glob, a source) is required: the parent ' +
                                'is kept only if it relates to it. Any other child is optional: it only lists what ' +
                                'the parent relates to. `some` makes a child required whatever it names: ' +
                                '`"main" { some writes data }` is main only ' +
                                'if it writes some data. It tests the line its own statement names. On a ' +
                                'top-level statement it is an error: there is no parent.',
                        },
                    ],
                };
            }
            if (word.word === 'forced') {
                return {
                    contents: [
                        { value: '**forced** (statement word)' },
                        {
                            value:
                                '`"p" { forced "x" }` draws a line from p to x, whether or not the index has one: ' +
                                'it requires nothing of either end. `forced(calls and writes) "x"` says what the line states. ' +
                                'A relationship word beside it is refused (`calls forced "x"`: write ' +
                                '`forced(calls) "x"`), and a `context` relationship of the block does not reach it.',
                        },
                    ],
                };
            }
            if (word.word === 'symbol') {
                return {
                    contents: [
                        { value: '**symbol** (statement word)' },
                        {
                            value:
                                'A statement stands for instances: the conditions in its braces must hold of one ' +
                                'instance (a declaration in a header and a definition in a source file are two). ' +
                                'Marked `symbol`, it stands for symbols, and its braces may hold of any instance of ' +
                                'one: `file("fs.h") { has func("vfs_read") symbol { "rw_verify_area" } }` keeps the ' +
                                'header although the call is in the definition. On a label use, `#a symbol` stands ' +
                                'for the symbols of the instances the label found.',
                        },
                    ],
                };
            }
            if (word.word === 'nested' || word.word === 'unnest') {
                return {
                    contents: [
                        { value: `**${word.word}** (traversal word)` },
                        {
                            value:
                                'What a statement in braces lists of what its parent contains. By default: every ' +
                                'descendant at any depth, except folded (macro-generated) symbols. `nested`: exactly ' +
                                'one structural level, folded or not (`file("main.c") { nested }` is the file\'s own ' +
                                'declarations). `unnest`: every descendant, folded ones too. Neither changes what a ' +
                                'relationship means.',
                        },
                    ],
                };
            }
            if (word.word === 'limits') {
                return {
                    contents: [
                        { value: '**limits** (statement word)' },
                        {
                            value:
                                '`limits(symbols=N, listing=M)` sets the limits of the statement it is written on: ' +
                                '`symbols`, how many distinct symbols it draws; `listing`, how many rows any one ' +
                                'listing of a node holds (its instances, its lines out). At least one is given; ' +
                                '`0` means unlimited. On a `context` line it holds for the block: ' +
                                '`mod("amdgpu") { context limits(symbols=300); func }`.',
                        },
                    ],
                };
            }
            const said = Object.hasOwn(WORD_HOVERS, word.word) ? WORD_HOVERS[word.word] : undefined;
            if (said) {
                return { contents: [{ value: said.title }, { value: said.text }] };
            }
            return null;
        },
    });

    // 6) Basic document formatting (very lightweight): just trims trailing spaces
    monaco.languages.registerDocumentFormattingEditProvider(languageId, {
        provideDocumentFormattingEdits(model) {
            const edits: monaco.languages.TextEdit[] = [];
            const lineCount = model.getLineCount();
            for (let i = 1; i <= lineCount; i++) {
                const line = model.getLineContent(i);
                const trimmed = line.replace(/\s+$/g, '');
                if (trimmed !== line) {
                    edits.push({
                        range: new monaco.Range(i, 1, i, line.length + 1),
                        text: trimmed,
                    });
                }
            }
            return edits;
        },
    });
}
