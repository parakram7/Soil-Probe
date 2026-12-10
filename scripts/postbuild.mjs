// Produce dist/artifact.html: the same page without the document skeleton, for hosts that add their own.
import { readFile, writeFile } from 'node:fs/promises';
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const head = html.match(/<head>([\s\S]*?)<\/head>/)[1].replace(/<meta charset[^>]*>\s*/, '').replace(/<meta name="viewport"[^>]*>\s*/, '');
const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1];
const out = head + body;
await writeFile(new URL('../dist/artifact.html', import.meta.url), out);
console.log('wrote dist/artifact.html');
