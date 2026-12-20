import type * as monaco from 'monaco-editor';

/**
 * A LANGUAGE IS REGISTERED WITH A MONACO ONCE: its id, and with it what
 * `setUp` hangs on the id (configuration, tokenizer, providers). Monaco's
 * providers add up: registered on every editor mount, each completion and
 * each hover would be offered once per mount. Whether it is done is read
 * from that Monaco's own registry of languages, so it holds per Monaco
 * instance, and still holds after a module is reloaded (hot reload: the
 * providers already registered stay until the page is reloaded).
 */
export function registerLanguageOnce(
  m: typeof monaco,
  language: monaco.languages.ILanguageExtensionPoint,
  setUp: () => void,
): void {
  if (m.languages.getLanguages().some((known) => known.id === language.id)) {
    return;
  }
  m.languages.register(language);
  setUp();
}
