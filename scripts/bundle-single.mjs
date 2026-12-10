// Build self-contained HTML files that open from disk with no server and no network:
//   dist/soil-probe.html  – Farmer App (public entry point)
//   dist/lab-studio.html  – Lab Studio (local workspace; not part of the public site)
// Only the modules reachable from each entry are embedded (as data: URLs wired with an import map).
import { readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const srcDir = join(root, 'dist', 'src');
const logo = (await readFile(join(root, 'assets', 'logo.svg'), 'utf8')).trim();
const favicon = 'data:image/svg+xml;base64,' + Buffer.from(logo).toString('base64');

const specRe = /(from\s*|import\s*\(\s*|import\s+)(['"])(\.[^'"]+)\2/g;

async function collect(entry) {
  const seen = new Map();
  const visit = async (key) => {
    if (seen.has(key)) return;
    let code = await readFile(join(srcDir, key), 'utf8');
    const deps = [];
    code = code.replace(specRe, (_, pre, q, spec) => {
      const dep = posix.normalize(posix.join(posix.dirname(key), spec));
      deps.push(dep);
      return `${pre}${q}soilprobe/${dep}${q}`;
    });
    seen.set(key, code);
    for (const d of deps) await visit(d);
  };
  await visit(entry);
  return seen;
}

const builds = [
  { entry: 'farmer.js', out: 'soil-probe.html', title: 'Soil Probe', css: ['styles.css', 'farmer.css'], bodyClass: 'farmer', lang: 'en',
    fonts: 'family=Inter:wght@400;500;600;700;800&family=Noto+Sans+Devanagari:wght@400;500;600;700&display=swap',
    description: 'Soil Probe: check your soil with your phone. Guided paper-strip test, English and Hindi.', theme: '#1f3d2b' },
  { entry: 'main.js', out: 'lab-studio.html', title: 'Soil Probe Lab Studio', css: ['styles.css'], bodyClass: '', lang: 'en',
    fonts: 'family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&family=Space+Grotesk:wght@500;600&display=swap',
    description: 'Soil Probe Lab Studio: calibration, blind checks and evidence (local workspace).', theme: '#0b64ad' },
];

for (const b of builds) {
  const mods = await collect(b.entry);
  const imports = {};
  for (const [key, code] of mods) imports[`soilprobe/${key}`] = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64');
  const css = (await Promise.all(b.css.map((f) => readFile(join(root, f), 'utf8')))).join('\n');
  const html = `<!doctype html>
<html lang="${b.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${b.title}</title>
<meta name="description" content="${b.description}">
<meta name="theme-color" content="${b.theme}">
<link rel="icon" type="image/svg+xml" href="${favicon}">
<style>
${css}
</style>
<script type="importmap">
${JSON.stringify({ imports })}
</script>
</head>
<body${b.bodyClass ? ` class="${b.bodyClass}"` : ''}>
<div id="app"><p style="padding:24px">Loading ${b.title}… (JavaScript is required. Open this file in Chrome, Edge, Firefox or Safari.)</p></div>
<script type="module">import 'soilprobe/${b.entry}';</script>
</body>
</html>
`;
  await writeFile(join(root, 'dist', b.out), html);
  console.log(`wrote dist/${b.out} (${(html.length / 1024).toFixed(0)} KB, ${mods.size} modules)`);
}
