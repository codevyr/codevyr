declare module "!!raw-loader!*" {
    const content: string;
    export default content;
}
/**
 * Monaco's compiler of a Monarch definition, which has no typings of its
 * own: the language's tests run the engine's grammar through it.
 */
declare module 'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js' {
    export function compile(languageId: string, json: object): { tokenizer: Record<string, unknown> };
}
