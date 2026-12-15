// Refreshes `tests/mock/language.json`, the tests' snapshot of the engine's
// language document (`GET /v1/language`: the words and the highlighting
// grammar), from the engine checkout's golden file, which the engine's own
// test holds equal to what the route serves:
//
//   npm run language:snapshot [-- <path to language.golden.json>]
//
// The default path is the engine checkout beside this one. The snapshot is
// for the tests alone (vitest and the e2e mocks); the app never imports it.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(process.argv[2] ?? resolve(here, '../../askl/askld/language/language.golden.json'));
const target = resolve(here, '../tests/mock/language.json');

const text = readFileSync(source, 'utf8');
const document = JSON.parse(text);
if (!Array.isArray(document.words) || typeof document.monarch?.tokenizer !== 'object') {
  console.error(`${source} is no language document: it has no \`words\` and no \`monarch.tokenizer\``);
  process.exit(1);
}
writeFileSync(target, text);
console.log(`${target}: ${document.words.length} words, from ${source}`);
