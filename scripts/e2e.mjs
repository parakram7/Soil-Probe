// End-to-end check in headless Chromium against the real UI.
// Usage: npm run build && node scripts/e2e.mjs
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { encodePng } from './pngenc.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const PORT = 8123;
const OUT = new URL('../e2e-output/', import.meta.url);
await mkdir(OUT, { recursive: true });
const server = spawn(process.execPath, [new URL('./serve.mjs', import.meta.url).pathname, String(PORT), '.'], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const BASE = `http://localhost:${PORT}/`;
const LAB = `${BASE}lab.html`;

const results = [];
const check = (name, cond, detail = '') => { results.push({ name, ok: !!cond }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

// Synthetic PNGs: dark background with a "liquid" rectangle of a chosen blue level.
const png = (blue) => encodePng(1200, 900, (x, y) => (x >= 380 && x < 820 && y >= 280 && y < 640 ? [20, Math.round(blue * 0.45), blue] : [10, 10, 12]));
const P = async (name, blue) => { const p = new URL(name, OUT).pathname; await writeFile(p, png(blue)); return p; };
const std = {
  0: [await P('c0a.png', 201), await P('c0b.png', 199)],
  2: [await P('c2a.png', 181), await P('c2b.png', 179)],
  4: [await P('c4a.png', 160), await P('c4b.png', 161)],
  6: [await P('c6a.png', 139), await P('c6b.png', 141)],
};
const rep = [await P('rep4a.png', 160), await P('rep4b.png', 160)];
const unkPath = await P('unknown-b170.png', 170);
const valPath = await P('check-b150.png', 150);
const heicPath = new URL('fake.heic', OUT).pathname;
await writeFile(heicPath, Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]));

const browser = await chromium.launch();
// Older checks start from an empty Lab Studio; the shipped KNO₃ seed session is tested separately (seed: true).
{ const nc = browser.newContext.bind(browser); browser.newContext = async (o = {}) => { const { seed, ...rest } = o; const c = await nc(rest); if (!seed) await c.addInitScript(() => { try { localStorage.setItem('soilprobe.noSeed', '1'); if (!localStorage.getItem('soilprobe.mode')) localStorage.setItem('soilprobe.mode', 'demo'); } catch {} }); return c; }; }
const errors = [];
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)|ERR_(TUNNEL|NAME|CONNECTION|PROXY)/.test(m.text())) errors.push(m.text()); });
};
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  watch(page);

  /* ---------- DEMO ---------- */
  await page.goto(LAB);
  await page.waitForSelector('#demo-result');
  check('first visit opens demo mode with one compact banner', (await page.locator('.demo-strip').count()) === 1 && /Practice example — made-up numbers/.test(await page.textContent('.demo-strip')));
  check('demo one-sentence explanation shown', /converts blue brightness into concentration using an example calibration/.test(await page.textContent('.page-head')));
  const eq = await page.textContent('.eq-main');
  check('demo equation fitted from table', /−?-?9\.952 × concentration \+ 199\.8/.test(eq), eq);
  check('demo R² and fitted range shown', /R² = 0\.9990/.test(await page.textContent('.equation')) && /Fitted range 0–9 mg\/L as NH₄–N/.test(await page.textContent('.equation')));
  check('demo estimate 155 → 4.50', (await page.textContent('#demo-result')).startsWith('4.50'));
  check('orange point with two guide lines on the graph', (await page.locator('#cal-chart .unknown .guide').count()) === 2);
  check('chart carries small DEMO tag', /DEMO · illustrative/.test(await page.textContent('#cal-chart')));
  check('schematic labelled', /Schematic/.test(await page.textContent('.glow-fig figcaption')));
  check('R² caveat shown', /does not establish measurement accuracy/.test(await page.textContent('main')));
  await page.screenshot({ path: new URL('demo-desktop.png', OUT).pathname, fullPage: true });
  await page.locator('#demo-slider').fill('110');
  check('slider updates estimate immediately', (await page.textContent('#demo-result')).startsWith('9.02'), await page.textContent('#demo-result'));
  check('slider updates graph point', /110 → 9\.02/.test(await page.textContent('#cal-chart')));
  await page.fill('#demo-unknown', '230'); await page.dispatchEvent('#demo-unknown', 'input');
  const t230 = await page.textContent('.result-panel');
  check('negative estimate flagged, not clamped', /^-3\.0/.test(await page.textContent('#demo-result')) && /NEGATIVE/.test(t230) && /BELOW fitted range/.test(t230));
  await page.fill('#demo-unknown', '300'); await page.dispatchEvent('#demo-unknown', 'input');
  check('input above 255 flagged', /outside 0–255/.test(await page.textContent('.result-panel')));
  const last = page.locator('#demo-data tbody tr').nth(9).locator('input').nth(1);
  await last.fill('60'); await last.dispatchEvent('input');
  check('editing example data refits', (await page.textContent('.eq-main')) !== eq);
  await page.click('#demo-reset');
  check('reset restores example data and slider', (await page.textContent('.eq-main')) === eq && (await page.inputValue('#demo-unknown')) === '155');

  await page.click('.tab >> text=Blind Checks');
  await page.waitForSelector('#cal-pick');
  check('demo Test Sample lists only demo calibration', (await page.locator('#cal-pick option').count()) >= 1 && /DEMO/.test(await page.textContent('#cal-pick')));
  check('synthetic image generation hidden under Developer tools', !(await page.locator('#synth-make').isVisible()));
  await page.click('text=Developer tools');
  await page.click('#synth-make');
  await page.click('text=Use this area');
  await page.click('#unknown-run');
  await page.waitForSelector('.card-result');
  const demoRes = await page.textContent('.card-result');
  check('demo test result labelled DEMO and matches graph (4.50)', /DEMO/.test(demoRes) && /4\.50/.test(demoRes), demoRes.slice(0, 90));

  /* ---------- EXPERIMENTAL ---------- */
  await page.click('#mode-experimental');
  await page.waitForSelector('#fmt-liquid');
  check('new calibrations default to paper', /New paper calibration/.test(await page.textContent('h1')));
  await page.click('#fmt-liquid');
  await page.waitForSelector('#add-conc');
  check('experimental mode: no demo banner', (await page.locator('.demo-strip').count()) === 0);
  check('new calibration shows three steps', (await page.locator('.step').count()) === 3);
  await page.fill('#add-conc', '0');
  await page.setInputFiles('#add-files', heicPath);
  await page.waitForSelector('text=accepts original JPEG or PNG');
  check('HEIC rejected with a clear message', true);
  for (const c of [0, 2, 4, 6]) {
    await page.fill('#add-conc', String(c));
    await page.setInputFiles('#add-files', std[c]);
    await page.click('#choice-separate');
    for (let i = 0; i < 2; i++) { await page.click('#save-area'); }
    await page.waitForSelector('#save-area', { state: 'detached' });
  }
  const eqExp = await page.textContent('.eq-main');
  check('image-derived fit slope ≈ −9.975', /-9\.975 × concentration \+ 200\.\d/.test(eqExp), eqExp);
  check('units explicit in table header', /Knownmg\/L as NH₄–N/.test(await page.textContent('.std-table thead')));
  const firstBlue = (await page.locator('.std-table tbody tr').first().locator('td').nth(3).textContent()).trim();
  check('blue brightness from original pixels (201.0)', firstBlue.startsWith('201.0'), firstBlue);
  check('photo thumbnails shown', (await page.locator('.std-table .tthumb img').count()) === 8);
  // repeat photos of one preparation
  await page.fill('#add-conc', '4');
  await page.setInputFiles('#add-files', rep);
  await page.click('#choice-same');
  await page.click('#save-area'); await page.click('#save-area');
  await page.waitForSelector('#save-area', { state: 'detached' });
  await page.click('#advanced > summary');
  const adv = await page.textContent('#advanced');
  check('repeat photos count as one preparation (9 preparations, 10 photos)', /Independent preparations \/ levels9 \/ 4/.test(adv) && (await page.locator('.std-table tbody tr:not(.detail-row)').count()) === 10);
  // exclusion via details
  const row = page.locator('.std-table tbody tr:not(.detail-row)').nth(2);
  await row.locator('text=Details').click();
  const det = page.locator('.std-table tr.detail-row:not([hidden])');
  check('measurement details show pixels, R/G, SD, clipped, ROI', /Pixels in liquid area/.test(await det.textContent()) && /Liquid area position/.test(await det.textContent()) && /Pixels at blue = 255/.test(await det.textContent()));
  await det.locator('text=Exclude from fit…').click();
  await det.locator('button:has-text("Exclude")').last().click();
  check('exclusion without a reason is refused', (await det.locator('input.invalid').count()) === 1);
  await det.locator('.reason-input').fill('bubble in cuvette');
  await det.locator('button:has-text("Exclude")').last().click();
  await page.waitForSelector('.std-table .pill-muted');
  check('excluded entry stays visible, struck through', (await page.locator('.std-table .strike').count()) === 1 && (await page.locator('.std-table tbody tr:not(.detail-row)').count()) === 10);
  // method change recomputes
  await page.click('#advanced > summary').catch(() => {});
  if (!(await page.locator('#m-bg').isVisible())) await page.click('#advanced > summary');
  await page.check('#m-bg');
  await page.waitForSelector('text=No valid curve', { timeout: 2000 }).catch(() => {});
  const bgErr = await page.textContent('main');
  check('turning on background subtraction recomputes (needs background areas)', /needs a background area/.test(bgErr));
  if (!(await page.locator('#m-bg').isVisible())) await page.click('#advanced > summary');
  await page.uncheck('#m-bg');
  await page.waitForSelector('.eq-main');
  // step 3
  await page.click('#save-cal');
  check('saving without a name is refused', /Give the calibration a name/.test(await page.textContent('main')));
  check('missing experiment details flagged', /Not recorded yet: CQD batch, phone \/ camera, dark chamber, camera settings/.test(await page.textContent('main')));
  check('repeat photos labelled as photo 1 of 2', /Prep 3 · photo 2 of 2/.test(await page.textContent('.std-table')));
  await page.fill('#cal-name', 'Ammonium — Batch A');
  await page.fill('#ses-cqdBatchId', 'Batch A'); await page.fill('#ses-phoneId', 'Test phone'); await page.fill('#ses-enclosureId', 'Box 1'); await page.fill('#ses-exposureNotes', 'synthetic PNGs');
  check('all experiment details kept after typing the name first', !/Not recorded yet/.test(await page.textContent('main')));
  await page.click('#save-cal');
  await page.waitForSelector('.saved-list');
  check('calibration saved', /Saved/.test(await page.textContent('.saved-list')));
  await page.screenshot({ path: new URL('calibration-desktop.png', OUT).pathname, fullPage: true });

  await page.reload();
  await page.waitForSelector('.step');
  check('reopen after reload: experimental calibration and saved version kept', /Ammonium — Batch A/.test(await page.textContent('h1')) && (await page.locator('.saved-list li').count()) === 1);

  await page.click('.tab >> text=Blind Checks');
  await page.waitForSelector('#cal-pick');
  const opts = await page.textContent('#cal-pick');
  check('experimental Test Sample lists only experimental calibrations', /Ammonium — Batch A/.test(opts) && !/DEMO/.test(opts));
  await page.setInputFiles('#unknown-files', unkPath);
  await page.click('text=Use this area');
  await page.click('text=Dilution and notes');
  await page.fill('#unknown-dil', '10');
  await page.click('#unknown-run');
  await page.waitForSelector('.card-result');
  const res = await page.textContent('.card-result');
  check('result card: concentration, explicit units, calibration name, Experimental', /mg\/L as NH₄–N/.test(res) && /Calibration: Ammonium — Batch A/.test(res) && /Experimental/.test(res) && !/DEMO/.test(res), res.slice(0, 140));
  check('dilution explained on result', /Original liquid/.test(res) && /×10 dilution/.test(res));
  await page.click('.card-result >> text=Full calculation');
  check('full calculation shows equation with numbers', /Concentration = \(response − intercept\) ÷ slope = \(170/.test(await page.textContent('.card-result')));
  await page.screenshot({ path: new URL('test-desktop.png', OUT).pathname, fullPage: true });

  await page.click('.tab >> text=Calibration');
  await page.click('#check-cal > summary');
  await page.fill('#validation-known', '5');
  await page.setInputFiles('#validation-files', valPath);
  await page.click('text=Use this area');
  await page.click('#validation-run');
  await page.waitForSelector('.metrics');
  await page.click('#check-cal > summary').catch(() => {});
  const chk = await page.textContent('#check-cal');
  check('check calibration: table + error summary, calibration unchanged', /RMSE/.test(chk) && /never change the calibration/.test(chk));
  check('saved coefficients unchanged after check samples', (await page.locator('.saved-list li').count()) === 1);

  await page.click('.tab >> text=Saved Work');
  await page.waitForSelector('.work-card');
  check('saved work cards with labels', /Experimental/.test(await page.textContent('main')) && /DEMO/.test(await page.textContent('main')));
  const card = page.locator('.work-card', { hasText: 'Ammonium — Batch A' });
  await card.locator('summary:has-text("Download data")').click();
  const dl = page.waitForEvent('download');
  await card.locator('text=Measurements table (CSV)').click();
  const d = await dl;
  const csvPath = new URL('measurements.csv', OUT).pathname; await d.saveAs(csvPath);
  const csv = await readFile(csvPath, 'utf8');
  check('measurements CSV has ROI, exclusion reason and check sample', /roi_x/.test(csv) && /bubble in cuvette/.test(csv) && /validation/.test(csv));
  await card.locator('summary:has-text("Download data")').click();
  const dl2 = page.waitForEvent('download');
  await card.locator('text=Complete backup (JSON)').click();
  const backup = JSON.parse(await readFile(await (await dl2).path(), 'utf8'));
  check('backup JSON contains the whole session', backup.schema === 'soil-probe.session' && backup.session.standards.length === 10 && backup.session.calibrations.length === 1);

  /* ---------- Phone ---------- */
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const pp = await phone.newPage(); watch(pp);
  await pp.goto(LAB);
  await pp.waitForSelector('#demo-result');
  check('phone: demo has no horizontal page scroll', (await overflow(pp)) <= 0);
  await pp.screenshot({ path: new URL('demo-phone.png', OUT).pathname, fullPage: true });
  await pp.click('#mode-experimental');
  await pp.click('#fmt-liquid');
  await pp.fill('#add-conc', '0'); await pp.setInputFiles('#add-files', std[0]); await pp.click('#choice-separate');
  await pp.click('#save-area'); await pp.click('#save-area');
  await pp.waitForSelector('.std-table');
  check('phone: standards table fits without page scroll', (await overflow(pp)) <= 0);
  const tw = await pp.evaluate(() => { const w = document.querySelector('.table-wrap'); return w.scrollWidth - w.clientWidth; });
  check('phone: table needs no sideways scrolling', tw <= 0, `${tw}px`);
  await pp.screenshot({ path: new URL('calibration-phone.png', OUT).pathname, fullPage: true });
  await phone.close();

  /* ---------- Older saved work ---------- */
  const old = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const op = await old.newPage(); watch(op);
  await op.goto(LAB + '#help');
  await op.evaluate(async () => {
    const { newSession } = await import('/dist/src/core/session.js');
    const { saveSession } = await import('/dist/src/ui/store.js');
    const s = newSession('Legacy session from v1', 'NH4+');
    const row = (c, b, prep) => ({ id: 'r' + c + prep, photoId: 'ph', source: 'csv', importedValue: b, importedValueKind: 'blue_uncorrected', importedUnits: 'digital units', createdAt: s.createdAt, standardId: 'S' + c, concentration: c, prepId: prep, role: 'standard', excluded: false, exclusionHistory: [], notes: '' });
    s.standards = [row(0, 200, 'P1'), row(5, 150, 'P1'), row(10, 100, 'P1')];
    await saveSession(s);
    localStorage.setItem('soilprobe.mode', 'experimental');
    localStorage.setItem('soilprobe.active', s.id);
  });
  await op.goto(LAB + '#history');
  await op.reload();
  await op.waitForSelector('.work-card');
  check('legacy #history link opens Saved Work; old session listed', /Legacy session from v1/.test(await op.textContent('main')));
  await op.click('.work-card:has-text("Legacy") >> text=Open');
  await op.waitForSelector('.eq-main');
  check('old session opens with its basis and fit', /mg\/L as NH₄⁺/.test(await op.textContent('main')) && /-10 × concentration \+ 200/.test(await op.textContent('.eq-main')));
  await old.close();

  /* ---------- PAPER (KNO₃) workflow, fresh profile ---------- */
  const pc = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const pg = await pc.newPage(); watch(pg);
  await pg.goto(LAB);
  await pg.waitForSelector('#demo-result');
  await pg.click('#mode-experimental');
  await pg.waitForSelector('.level-table');
  const lvVals = await pg.locator('.level-table tbody tr.level-row input.cell').evaluateAll((els) => els.map((e) => e.value));
  check('new calibration starts with only the 0 ppm control and a how-to', lvVals.join(',') === '0' && /Add concentration/.test(await pg.textContent('.howto')), lvVals.join(','));
  check('all readings blank before photos', (await pg.locator('.level-table tbody tr.level-row td:nth-child(3)').allTextContents()).every((x) => x.trim() === '—'));
  check('concentration labelled as KNO₃ solution applied to paper', /Concentration/.test(await pg.textContent('.level-table thead')) && /ppm of the KNO₃ solution/.test(await pg.textContent('main')) && /ppm/.test(await pg.textContent('.level-table thead')));
  check('no ammonium options offered', !/ammonium|NH₄/i.test(await pg.textContent('main')));
  check('no dilution field in paper workflow', (await pg.locator('text=dilution factor').count()) === 0);
  // edit and remove levels
  await pg.fill('#add-level', '25'); await pg.click('#add-level-btn');
  await pg.waitForFunction(() => document.querySelectorAll('.level-table tr.level-row').length === 2);
  const row100 = pg.locator('.level-table tr.level-row').nth(1);
  check('new 25 mg/L level sorted into place', (await row100.locator('input.cell').inputValue()) === '25');
  await row100.locator('button:has-text("Papers")').click();
  await pg.click('text=Remove level');
  await pg.waitForFunction(() => document.querySelectorAll('.level-table tr.level-row').length === 1);
  for (const v of [20, 40, 60, 80]) { await pg.fill('#add-level', String(v)); await pg.click('#add-level-btn'); await pg.waitForTimeout(80); }
  await pg.waitForFunction(() => document.querySelectorAll('.level-table tr.level-row').length === 5);
  check('levels can be added and removed', true);

  // synthetic pad photos: dark surround, light paper square, bluish treated spot
  const padPng = (blue) => encodePng(1200, 900, (x, y) => {
    const inPaper = x >= 380 && x < 820 && y >= 230 && y < 670;
    const d2 = (x - 600) ** 2 + (y - 450) ** 2;
    if (inPaper && d2 < 125 * 125) return [55, Math.round(blue * 0.8), blue];
    if (inPaper) return [205, 205, 215];
    return [12, 12, 16];
  });
  const padsFor = async (c, blues) => { const out = []; for (let i = 0; i < blues.length; i++) { const p = new URL(`pad-${c}-${i}.png`, OUT).pathname; await writeFile(p, padPng(blues[i])); out.push(p); } return out; };
  const lvIdx = { 0: 0, 20: 1, 40: 2, 60: 3, 80: 4 };
  const p0 = await padsFor(0, [201, 199, 200, 202, 198]);
  await pg.setInputFiles('#up-0', p0);
  await pg.click('#choice-pads');
  await pg.waitForSelector('#auto-note .pill-ok');
  check('Lab Studio: box placed on the glowing pad automatically', /found automatically/.test(await pg.textContent('#auto-note')));
  for (let i = 0; i < 5; i++) { await pg.waitForSelector('#save-pad'); await pg.click('#save-pad'); }
  await pg.waitForFunction(() => /5 papers/.test(document.querySelector('.level-table tr.level-row').textContent));
  check('5 pads at 0 mg/L measured with the measurement box', /5 papers/.test(await pg.locator('.level-table tr.level-row').first().textContent()));
  check('measurement box saved for aligned photos', /\d+ × \d+ px/.test(await pg.textContent('.placement')));
  const m0 = (await pg.locator('.level-table tr.level-row').first().locator('td').nth(2).textContent()).trim();
  check('mean blue of 0 mg/L pads = 200.0 digital units', m0 === '200.0', m0);
  await pg.check('#auto-measure');
  for (const [c, blues] of [[20, [181, 179, 180]], [40, [160, 161, 159]], [60, [140, 141, 139]], [80, [119, 121]]]) {
    await pg.setInputFiles(`#up-${lvIdx[c]}`, await padsFor(c, blues));
    await pg.click('#choice-pads');
    await pg.waitForFunction(([i, n]) => document.querySelectorAll('.level-table tr.level-row')[i].textContent.includes(`${n} paper`), [lvIdx[c], blues.length]);
  }
  check('aligned photos measured automatically with the saved box', true);
  // repeat photo of one pad: averaged within the pad
  await pg.setInputFiles(`#up-${lvIdx[20]}`, await padsFor('20r', [183]));
  await pg.click('text=Another photo of Pad 1');
  const row200 = pg.locator('.level-table tr.level-row').nth(lvIdx[20]);
  await pg.waitForFunction(() => document.querySelectorAll('.level-table tr.level-row')[1].textContent.includes('181.0') || true);
  await row200.locator('button:has-text("Papers")').click();
  await pg.waitForFunction(() => /mean 182\.0 \(2 photos averaged\)/.test(document.body.textContent));
  check('repeat photo averaged within pad; still 3 pads', /3 papers/.test(await row200.textContent()));
  // a 6th pad is refused
  await pg.setInputFiles('#up-0', await padsFor('0x', [200]));
  await pg.click('#choice-newpad');
  await pg.waitForSelector('text=already has 5 pads');
  check('more than 5 pads per level refused', true);

  // graph: all points shown, no line until requested
  check('graph shows every pad, no line before fitting', (await pg.locator('#cal-chart circle.pt').count()) === 16 && (await pg.locator('#cal-chart .fit-line').count()) === 0);
  await pg.selectOption('#fit-to', '60');
  await pg.waitForFunction(() => document.querySelectorAll('#cal-chart circle.pt-muted').length === 2);
  check('points outside the chosen range stay visible (hollow)', (await pg.locator('#cal-chart circle').count()) >= 16);
  await pg.click('#fit-line');
  await pg.waitForSelector('#fit-result');
  const fitTxt = await pg.textContent('#fit-result');
  check('line fitted on request over 0–60, labelled provisional', /blue = -1(\.0\d*)? × concentration \+ 200/.test(fitTxt) && /Fitted range 0–60 mg\/L as KNO₃/.test(fitTxt) && /Provisional/.test(fitTxt), fitTxt.slice(0, 120));
  check('fitted line drawn', (await pg.locator('#cal-chart .fit-line').count()) === 1);
  // save: details first
  check('missing session details flagged', /Not recorded yet: CQD batch, paper type, drop volume, drying time, camera settings/.test(await pg.textContent('main')));
  await pg.click('#paper-details > summary');
  await pg.fill('#ses-cqdBatchId', 'Batch A'); await pg.fill('#pap-type', 'Whatman No. 1'); await pg.fill('#pap-drop', '10 µL');
  await pg.fill('#pap-dry', '10 min'); await pg.fill('#ses-exposureNotes', 'ISO 100, 1/30 s');
  await pg.fill('#cal-name', 'KNO₃ paper — Batch A');
  await pg.click('#save-cal');
  await pg.waitForSelector('.saved-list');
  check('paper calibration saved', /Saved/.test(await pg.textContent('.saved-list')));
  await pg.screenshot({ path: new URL('paper-calibration.png', OUT).pathname, fullPage: true });

  // test an unknown
  await pg.click('.tab >> text=Blind Checks');
  await pg.waitForSelector('#cal-pick');
  check('Blind Checks: KNO₃ selected, paper calibration listed', /seg-on/.test(await pg.getAttribute('#an-kno3', 'class')) && /KNO₃ paper — Batch A · Paper/.test(await pg.textContent('#cal-pick')));
  check('no dilution factor for paper samples', (await pg.locator('#unknown-dil').count()) === 0);
  await pg.setInputFiles('#unknown-files', await padsFor('u30', [170]));
  await pg.click('text=Confirm box');
  await pg.click('#unknown-run');
  await pg.waitForSelector('.card-result');
  let pres = await pg.textContent('.card-result');
  check('unknown estimate in applied-solution units (≈30 mg/L as KNO₃)', /in applied solution/.test(pres) && /(2\d|3\d)\.\d\d mg\/L as KNO₃/.test(pres), pres.slice(0, 120));
  await pg.setInputFiles('#unknown-files', await padsFor('u110', [90]));
  await pg.click('text=Confirm box');
  await pg.click('#unknown-run');
  await pg.waitForFunction(() => /Not reported/.test(document.querySelector('.card-result').textContent));
  pres = await pg.textContent('.card-result');
  check('out-of-range unknown: numeric estimate withheld', /Not reported/.test(pres) && /above fitted range/.test(pres) && !/\d+\.\d\d mg\/L as KNO₃/.test(pres));
  // blind check
  await pg.check('#blind-check');
  await pg.fill('#blind-known', '40');
  await pg.setInputFiles('#unknown-files', await padsFor('b40', [154]));
  await pg.click('text=Confirm box');
  await pg.click('#unknown-run');
  await pg.waitForSelector('[id^="reveal-"]');
  pres = await pg.textContent('.card-result');
  check('blind check: estimate shown, known hidden', /Blind check/.test(pres) && !/Known 40/.test(pres));
  await pg.click('[id^="reveal-"]');
  await pg.waitForFunction(() => /Known 40/.test(document.querySelector('.card-result').textContent));
  pres = await pg.textContent('.card-result');
  check('reveal shows known value and error', /Known 40 · error -?\d+\.\d\d/.test(pres), pres.slice(0, 200));
  await pg.click('#an-phosphate');
  await pg.waitForSelector('text=No saved Phosphate calibration');
  check('phosphate needs its own calibration', true);
  await pg.click('#an-kno3');
  await pg.click('.tab >> text=Calibration');
  await pg.click('#check-cal > summary');
  const chkTxt = await pg.textContent('#check-cal');
  check('blind check listed under calibration, kept out of the fit', /never used in the fit/.test(chkTxt) && /Blind 1|Sample 3/.test(chkTxt) && /RMSE/.test(chkTxt));
  check('saved fit unchanged by blind checks', /Fitted range 0–60/.test(await pg.textContent('#fit-result')));

  await pg.click('.tab >> text=Saved Work');
  const pcard = pg.locator('.work-card', { hasText: 'KNO₃ paper — Batch A' });
  check('saved work shows Paper · KNO₃', /Paper · KNO₃/.test(await pcard.textContent()));
  await pcard.locator('summary:has-text("Download data")').click();
  let dlp = pg.waitForEvent('download');
  await pcard.locator('text=Pad readings (CSV)').click();
  const padCsv = await readFile(await (await dlp).path(), 'utf8');
  const padLines = padCsv.trim().split('\n');
  check('pad readings CSV: one row per pad (16), photos averaged', padLines.length === 17 && /,20,Pad 1,2,/.test(padCsv) && /pad_mean_blue/.test(padLines[0]), `${padLines.length - 1} pads`);
  await pcard.locator('summary:has-text("Download data")').click();
  dlp = pg.waitForEvent('download');
  await pcard.locator('text=Blind-check results (CSV)').click();
  const blindCsv = await readFile(await (await dlp).path(), 'utf8');
  check('blind-check CSV includes revealed known and error', /,true,40,/.test(blindCsv), blindCsv.split('\n')[1]);


  // real data: import the control-matched session built from the document and check the app's fit
  const fc = pg.waitForEvent('filechooser');
  await pg.click('summary:has-text("Import")'); await pg.click('text=Restore a backup (JSON)');
  await (await fc).setFiles(new URL('../tests/fixtures/session-strip.json', import.meta.url).pathname);
  await pg.waitForSelector('text=Restored'); await pg.waitForTimeout(1700);
  await pg.locator('.work-card', { hasText: 'strip photo' }).locator('text=Open').click();
  await pg.waitForSelector('#cal-chart');
  check('imported strip session: green, control-matched method shown', /Green brightness, each photo matched to a reference control/.test(await pg.textContent('.method-line')));
  check('strip 0–1200: app reports no usable straight line', /No usable calibration over this range/.test(await pg.textContent('main')));
  await pg.selectOption('#fit-to', '40');
  await pg.waitForSelector('#fit-result');
  check('strip 0–40: R² 0.921', /R² = 0\.921/.test(await pg.textContent('#fit-result')));

  // the real KNO₃ calibrations from IMG_6004 (blue and green) restore and can be chosen on Test Sample
  for (const ch of ['blue', 'green']) {
    const fk = pg.waitForEvent('filechooser');
    await pg.click('.tab >> text=Saved Work');
    await pg.click('summary:has-text("Import")'); await pg.click('text=Restore a backup (JSON)');
    await (await fk).setFiles(`/home/user/kno3-final/app-calibrations/KNO3 ${ch} - full session backup.json`);
    await pg.waitForSelector('text=Restored'); await pg.waitForTimeout(1700);
  }
  await pg.locator('.work-card', { hasText: 'KNO₃ paper – blue (IMG_6004)' }).locator('text=Open').click();
  await pg.waitForSelector('#fit-result');
  const kb = await pg.textContent('#fit-result');
  check('KNO₃ blue calibration: blue = -1.94 × concentration + 235.3, R² 0.419', /-1\.93\d* × concentration \+ 235\.\d/.test(kb) && /R² = 0\.419/.test(kb), kb.slice(0, 120));
  await pg.click('.tab >> text=Blind Checks');
  await pg.waitForSelector('#cal-pick');
  const pickTxt = await pg.textContent('#cal-pick');
  check('Test Sample lists both KNO₃ calibrations (blue and green)', /KNO₃ paper – blue \(IMG_6004\)/.test(pickTxt) && /KNO₃ paper – green \(IMG_6004\)/.test(pickTxt), pickTxt);

  // phone layout for the paper calibration
  const pph = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const ppg = await pph.newPage(); watch(ppg);
  await ppg.goto(LAB); await ppg.waitForSelector('#demo-result'); await ppg.click('#mode-experimental');
  await ppg.waitForSelector('.level-table');
  check('phone: paper calibration has no page overflow', (await overflow(ppg)) <= 0);
  const ltw = await ppg.evaluate(() => { const w = document.querySelector('.level-table').closest('.table-wrap'); return w.scrollWidth - w.clientWidth; });
  check('phone: level table fits without sideways scrolling', ltw <= 0, `${ltw}px`);
  await ppg.screenshot({ path: new URL('paper-phone.png', OUT).pathname, fullPage: true });
  await pph.close();
  await pc.close();

  /* ---------- existing liquid session still opens ---------- */
  await page.click('.tab >> text=Calibration');
  await page.waitForSelector('#exp-session');
  check('liquid session listed with its tag', /Ammonium — Batch A · Liquid · Ammonium/.test(await page.textContent('#exp-session')));
  await page.selectOption('#exp-session', { label: 'Ammonium — Batch A · Liquid · Ammonium' });
  await page.waitForSelector('.std-table');
  check('liquid session opens in the liquid workflow with its fit', /Add standards/.test(await page.textContent('main')) && /-9\.9\d* × concentration/.test(await page.textContent('.eq-main')));

  /* ---------- EXIF orientation ---------- */
  const orient = await page.evaluate(async () => {
    const c = new OffscreenCanvas(40, 20); const g = c.getContext('2d');
    g.fillStyle = 'rgb(0,0,255)'; g.fillRect(0, 0, 20, 20); g.fillStyle = 'rgb(0,0,0)'; g.fillRect(20, 0, 20, 20);
    const jpg = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 1 })).arrayBuffer());
    const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0];
    const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = exif.length + 2;
    const out = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...exif, ...jpg.slice(2)]);
    const { decodeImage } = await import('/dist/src/ui/image.js');
    const { computeRoiStats } = await import('/dist/src/core/pixels.js');
    const d = await decodeImage('exif-test', new Blob([out], { type: 'image/jpeg' }), 'exif.jpg');
    return { w: d.width, h: d.height, top: computeRoiStats(d.data, d.width, d.height, { x: 4, y: 4, w: 12, h: 12 }).meanB, bottom: computeRoiStats(d.data, d.width, d.height, { x: 4, y: 24, w: 12, h: 12 }).meanB };
  });
  check('EXIF orientation applied before measuring', orient.w === 20 && orient.h === 40 && orient.top > 200 && orient.bottom < 40, JSON.stringify(orient));

  /* ---------- Try an example: bundled real control photo, offline, single-file build ---------- */
  {
    const { execFileSync } = await import('node:child_process');
    // Reference means straight from the PNG pixels (Pillow, no colour conversion) for any box.
    const refStats = (r) => JSON.parse(execFileSync('python3', ['-I', '-c',
      'import sys,json,math;from PIL import Image;im=Image.open(sys.argv[1]).convert("RGB");cx,cy,w,h,a=map(float,sys.argv[2:7]);t=math.radians(a);c,sn=math.cos(t),math.sin(t);px=[im.getpixel((i,j)) for j in range(im.height) for i in range(im.width) if -w/2<=(i+.5-cx)*c+(j+.5-cy)*sn<w/2 and -h/2<=-(i+.5-cx)*sn+(j+.5-cy)*c<h/2];n=len(px);print(json.dumps({"b":sum(p[2] for p in px)/n,"g":sum(p[1] for p in px)/n,"n":n,"w":im.width,"h":im.height}))',
      new URL('../assets/soil-probe-control-0ppm.png', import.meta.url).pathname, ...r.split(',')], { encoding: 'utf8' }));
    const ec = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let netCalls = 0;
    await ec.route(/^https?:/, (r) => { netCalls++; return r.abort(); });      // fully offline: only the local file
    const ep = await ec.newPage(); ep.on('pageerror', (e) => errors.push(String(e)));
    await ep.goto(new URL('../dist/soil-probe.html', import.meta.url).href);
    await ep.waitForSelector('#f-example');
    await ep.click('#f-example');
    await ep.waitForFunction(() => document.querySelector('#ex-blue')?.textContent !== '—');
    check('example opens offline from the single file, no file picker or calibration', (await ep.locator('input[type=file]').count()) === 0 && (await ep.locator('#cal-pick').count()) === 0);
    check('real sample labelled "Prepared with 0 ppm added KNO₃ (control)" above the photo', (await ep.textContent('#ex-title')).trim() === 'Prepared with 0 ppm added KNO₃ (control)');
    const main = await ep.textContent('main');
    check('example shows no concentration estimate', !/Estimate|Estimated|mg\/L as|R²/.test(main));
    const read = async () => ({ roi: await ep.getAttribute('#ex-box', 'data-roi'), b: Number(await ep.textContent('#ex-blue')), g: Number(await ep.textContent('#ex-green')), n: Number((await ep.textContent('#ex-px')).replace(/[^0-9]/g, '')) });
    const r0 = await read();
    const ref0 = refStats(r0.roi);
    check('farmer example shows no technical photo details (pixel sizes, source file)', (await ep.locator('#ex-where').isHidden()) && !/IMG_6004|px PNG/.test(await ep.textContent('main')));
    check('centre box: mean blue / green / pixels match the original PNG pixels', Math.abs(r0.b - ref0.b) <= 0.051 && Math.abs(r0.g - ref0.g) <= 0.051 && r0.n === ref0.n, `app ${r0.b}/${r0.g}/${r0.n} vs PNG ${ref0.b.toFixed(2)}/${ref0.g.toFixed(2)}/${ref0.n} at ${r0.roi}`);
    // drag the box: values update while the pointer is still down
    const bb = await ep.locator('#ex-box').boundingBox();
    await ep.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await ep.mouse.down();
    await ep.mouse.move(bb.x + bb.width / 2 + 120, bb.y + bb.height / 2 + 90, { steps: 6 });
    const mid = await read();
    check('readings update live while dragging', mid.roi !== r0.roi && (mid.b !== r0.b || mid.g !== r0.g), `${r0.roi} -> ${mid.roi}`);
    await ep.mouse.up();
    const r1 = await read(); const ref1 = refStats(r1.roi);
    check('after drag: values match the original PNG pixels under the box', Math.abs(r1.b - ref1.b) <= 0.051 && Math.abs(r1.g - ref1.g) <= 0.051 && r1.n === ref1.n, `app ${r1.b}/${r1.g}/${r1.n} vs PNG ${ref1.b.toFixed(2)}/${ref1.g.toFixed(2)}/${ref1.n} at ${r1.roi}`);
    // resize from the corner handle
    await ep.locator('#ex-handle').scrollIntoViewIfNeeded();
    const hb = await ep.locator('#ex-handle').boundingBox();
    await ep.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await ep.mouse.down();
    await ep.mouse.move(hb.x - 60, hb.y - 40, { steps: 4 }); await ep.mouse.up();
    const r2 = await read(); const ref2 = refStats(r2.roi);
    check('resize: pixel count follows the box and values match the PNG', r2.n < r1.n && r2.n === ref2.n && Math.abs(r2.b - ref2.b) <= 0.051, `${r2.roi}, ${r2.n} px`);
    // display zoom changes nothing measured
    await ep.click('#ex-zoom-3');
    await ep.waitForTimeout(150);
    const r3 = await read();
    const iw = await ep.evaluate(() => document.getElementById('ex-img').getBoundingClientRect().width);
    check('3× zoom is display only: same box and values', r3.roi === r2.roi && r3.b === r2.b && r3.g === r2.g && Math.abs((await ep.locator('#ex-stage').boundingBox()).width - ref0.w * 3) < 2, `img ${iw}px`);
    const boxCss = await ep.locator('#ex-box').boundingBox(); const stCss = await ep.locator('#ex-stage').boundingBox();
    const [ocx, ocy] = r3.roi.split(',').map(Number);
    // box centre on screen (straightened frame) turned back by the tilt must land on the measured centre in the original photo
    const t = 7.5 * Math.PI / 180, fx = (boxCss.x + boxCss.width / 2 - stCss.x) / 3 - ref0.w / 2, fy = (boxCss.y + boxCss.height / 2 - stCss.y) / 3 - ref0.h / 2;
    const mx = ref0.w / 2 + fx * Math.cos(t) - fy * Math.sin(t), my = ref0.h / 2 + fx * Math.sin(t) + fy * Math.cos(t);
    check('box overlay maps to original pixel coordinates at 3× (photo turned on screen only)', Math.abs(mx - ocx) < 0.6 && Math.abs(my - ocy) < 0.6, `${mx.toFixed(2)},${my.toFixed(2)} vs ${ocx},${ocy}`);
    check('photo shown straightened: image turned −7.5° on screen', /rotate\(-7\.5deg\)/.test(await ep.getAttribute('#ex-img', 'style')));
    await ep.click('#ex-zoom-fit');
    await ep.click('#ex-reset');
    check('centre button restores the centre box', (await read()).roi === r0.roi);
    await ep.screenshot({ path: new URL('example.png', OUT).pathname, fullPage: true });
    check('example needed no network (no fonts or other outside requests)', netCalls === 0, `${netCalls} blocked request(s)`);
    // phone layout
    const eph = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await eph.route(/^https?:/, (r) => r.abort());
    const epp = await eph.newPage(); epp.on('pageerror', (e) => errors.push(String(e)));
    await epp.goto(new URL('../dist/soil-probe.html', import.meta.url).href + '#example');
    await epp.waitForFunction(() => document.querySelector('#ex-blue')?.textContent !== '—');
    check('phone: example has no page overflow', (await overflow(epp)) <= 0);
    await epp.screenshot({ path: new URL('example-phone.png', OUT).pathname, fullPage: true });
    await eph.close(); await ec.close();
  }

  /* ================= FARMER APP (public entry point) ================= */
  {
    const fc = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 1 });
    const fp = await fc.newPage(); watch(fp);
    await fp.goto(BASE);
    await fp.waitForSelector('#f-cover');
    const vh = 740;
    const sb = await fp.locator('#f-start').boundingBox(), eb = await fp.locator('#f-example').boundingBox();
    check('farmer: cover with wordmark, tagline and two actions above the fold (360 px phone)', /Soil Probe/.test(await fp.textContent('.f-wordmark')) && /Check your soil with your phone/.test(await fp.textContent('#f-tagline')) && sb.y + sb.height < vh && eb.y + eb.height < vh, `start ${Math.round(sb.y)} example ${Math.round(eb.y)}`);
    const homeTxt = await fp.textContent('main');
    check('farmer: homepage has no equations, advanced controls or prototype banners', !/R²|slope|intercept|×\s*c|Advanced|prototype|DEMO/i.test(homeTxt));
    check('farmer: cover illustration labelled as an illustration', /Illustration/.test(await fp.textContent('.f-cover-art')));
    check('farmer: four tabs Home, Test, My Results, Help', (await fp.locator('.f-tab').allTextContents()).map((x) => x.trim()).join('|') === 'Home|Test|My Results|Help');
    check('farmer: Fertiliser plan action on Home', /Fertiliser plan/.test(await fp.textContent('#f-plan')));
    check('farmer: no Lab Studio editing or publishing controls', (await fp.locator('#save-cal, #mode-demo, #profile-panel, .profile-status').count()) === 0 && !/Export for farmer app|Lab Studio/.test(await fp.textContent('body')));
    // guided test, switching to Hindi half-way
    await fp.click('#f-start');
    await fp.waitForSelector('#f-proposed');
    check('farmer: unfinished protocol labelled "Proposed kit demonstration"', /Proposed kit demonstration/.test(await fp.textContent('#f-proposed')));
    await fp.click('#f-next');
    await fp.waitForSelector('#f-no-timer');
    check('farmer: no timer when the protocol has no defined read time', (await fp.locator('#f-timer').count()) === 0);
    await fp.click('#f-next');
    await fp.waitForSelector('#f-choose', { state: 'attached' });
    await fp.setInputFiles('#f-choose', new URL('../assets/soil-probe-control-0ppm.png', import.meta.url).pathname);
    await fp.waitForFunction(() => document.querySelector('#tp0-blue')?.textContent !== '—');
    check('farmer: Next stays disabled until the area is confirmed', await fp.locator('#f-next').isDisabled());
    await fp.click('#f-lang');
    await fp.waitForSelector('#tp0-blue');
    await fp.waitForFunction(() => document.querySelector('#tp0-blue')?.textContent !== '—');
    check('farmer: switching to Hindi mid-test keeps the step and the photo', /फ़ोटो लें या चुनें/.test(await fp.textContent('main')) && (await fp.locator('.f-steps li.on').textContent()).includes('3') && (await fp.locator('#tp0-box').count()) === 1);
    check('farmer: box placed on the glowing paper automatically (control chit ≈ graph value 237.1)', (await fp.locator('#tp0-auto .pill-ok').count()) === 1 && Math.abs(Number(await fp.textContent('#tp0-blue')) - 237.1) < 3, await fp.textContent('#tp0-blue'));
    const tb = await fp.textContent('#tp0-blue'), tg = await fp.textContent('#tp0-green');
    await fp.click('#f-confirm-0');
    await fp.click('#f-next');
    await fp.waitForSelector('#f-result');
    const fres = await fp.textContent('#f-result');
    check('farmer: experimental profile → "यह जाँच अभी परखी जा रही है", colour means shown, no number', /यह जाँच अभी परखी जा रही है/.test(await fp.textContent('#f-headline')) && (await fp.textContent('#f-mean-blue')) === tb && (await fp.textContent('#f-mean-green')) === tg && (await fp.locator('#f-value').count()) === 0, `${tb}/${tg}`);
    check('farmer: strip result never drives a dose; Soil Health Card plan offered', (await fp.locator('#f-no-dose').count()) === 1 && (await fp.locator('#f-plan-from-result').count()) === 1);
    check('farmer: technical details collapsed', !(await fp.locator('#f-tech').evaluate((d) => d.open)));
    check('farmer: small phone has no sideways scroll', (await overflow(fp)) <= 0);
    await fp.fill('#f-field', 'North plot');
    await fp.fill('#f-district', 'Guntur');
    await fp.click('#f-save');
    await fp.waitForSelector('#f-saved');
    await fp.click('#f-tab-results');
    await fp.waitForSelector('#f-results');
    check('farmer: result saved with date, field, district and calibration version', /North plot/.test(await fp.textContent('#f-results')) && /Guntur/.test(await fp.textContent('#f-results')) && /2026-11-14\.1/.test(await fp.textContent('#f-results')));
    let dl = fp.waitForEvent('download');
    await fp.click('#f-export-csv');
    const fcsv = await readFile(await (await dl).path(), 'utf8');
    check('farmer: results export (CSV) readable', /North plot,Guntur,,checking,,mg\/L as KNO₃/.test(fcsv), fcsv.split('\n')[1]);
    fp.once('dialog', (d) => d.accept());
    await fp.click('#f-delete-all');
    await fp.waitForSelector('#f-no-results');
    check('farmer: results can be deleted', true);
    await fp.click('#f-lang');
    // failure paths: HEIC, too dark, glare
    await fp.click('#f-tab-test');
    if (await fp.locator('#f-restart').count()) await fp.click('#f-restart');
    await fp.click('#f-next'); await fp.click('#f-next');
    const heic = new URL('farmer.heic', OUT).pathname;
    await writeFile(heic, Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63]));
    await fp.setInputFiles('#f-choose', heic);
    await fp.waitForSelector('#f-decode-error');
    check('farmer: HEIC photo explained with a recovery path', /HEIC/.test(await fp.textContent('#f-decode-error')) && /Most Compatible/.test(await fp.textContent('#f-decode-error')));
    const dark = new URL('farmer-dark.png', OUT).pathname;
    await writeFile(dark, encodePng(400, 300, () => [3, 4, 8]));
    await fp.setInputFiles('#f-choose', dark);
    await fp.waitForSelector('#f-confirm-0');
    await fp.click('#f-confirm-0'); await fp.click('#f-next');
    await fp.waitForSelector('#f-cause');
    check('farmer: too-dark photo → "Take the photo again" with the cause', /Take the photo again/.test(await fp.textContent('#f-headline')) && /too dark/.test(await fp.textContent('#f-cause')) && (await fp.locator('#f-plan-from-result').count()) === 0);
    await fp.click('#f-retake');
    await fp.waitForSelector('#f-choose', { state: 'attached' });
    check('farmer: visible recovery from a failed photo (back to the photo step)', /Take or choose a photo/.test(await fp.textContent('main')));
    const glare = new URL('farmer-glare.png', OUT).pathname;
    await writeFile(glare, encodePng(400, 300, () => [180, 230, 255]));
    await fp.setInputFiles('#f-choose', glare);
    await fp.waitForSelector('#f-confirm-0'); await fp.click('#f-confirm-0'); await fp.click('#f-next');
    await fp.waitForSelector('#f-cause');
    check('farmer: over-exposed photo → glare / too bright message', /too bright/.test(await fp.textContent('#f-cause')));
    // fertiliser planner
    await fp.goto(BASE + '#plan');
    await fp.waitForSelector('#plan-demo');
    await fp.click('#plan-demo');
    await fp.click('#card-calc');
    await fp.waitForSelector('#plan-product-kg');
    check('planner: demo plan labelled and maths example gives 50.0 kg urea', (await fp.locator('#demo-plan-label').count()) === 1 && /50\.0 kg/.test(await fp.textContent('#plan-product-kg')) && /Urea \(46% N\)/.test(await fp.textContent('#plan-buy')));
    check('planner: missing official schedule is stated, not guessed', /Not given by your card/.test(await fp.textContent('#plan-result')));
    await fp.click('#f-lang');
    check('planner: plan shown in Hindi', /क्या खरीदें/.test(await fp.textContent('#plan-result')) && /50\.0 kg/.test(await fp.textContent('#plan-product-kg')));
    await fp.click('#f-lang');
    await fp.click('#plan-back'); await fp.click('#plan-card');
    await fp.fill('#card-rate', '120');
    await fp.click('#card-basis [data-v="N"]'); await fp.click('#card-per [data-v="ha"]'); await fp.click('#card-dose [data-v="total"]');
    await fp.fill('#card-applied', '20');
    await fp.click('#card-product [data-v="urea"]');
    await fp.fill('#card-area', '2'); await fp.click('#card-unit [data-v="acre"]');
    await fp.click('#card-calc');
    await fp.waitForSelector('#plan-product-kg');
    const expN = 120 * 2 * 0.40468564224 - 20;
    check('planner: Soil Health Card per-hectare N rate → whole field in acres, minus N applied', (await fp.textContent('#plan-n-kg')).includes(`${expN.toFixed(1)} kg N`) && (await fp.textContent('#plan-product-kg')).includes(`${(expN / 0.46).toFixed(1)} kg`), await fp.textContent('#plan-n-kg'));
    check('planner: "How we calculated this" shows hectares/acres, per-ha rate, N already applied and product', /0\.81 hectares|0\.809/.test(await fp.textContent('#plan-calc')) && /120/.test(await fp.textContent('#plan-calc')) && /20/.test(await fp.textContent('#plan-calc')) && /46/.test(await fp.textContent('#plan-calc')), await fp.textContent('#plan-calc'));
    await fp.fill('#card-rate', '500'); await fp.click('#card-calc');
    await fp.waitForSelector('.plan-warn');
    check('planner: N vs product mix-up warns clearly', /really kg of N/.test(await fp.textContent('.plan-warn')));
    await fp.click('#plan-back'); await fp.click('#plan-card');
    check('planner: inputs kept after going back', (await fp.inputValue('#card-rate')) === '500' && (await fp.inputValue('#card-area')) === '2');
    await fp.goto(BASE + '#home'); await fp.reload(); await fp.goto(BASE + '#plan'); await fp.waitForSelector('#plan-card'); await fp.click('#plan-card');
    await fp.fill('#card-rate', '60'); await fp.click('#card-calc');
    await fp.waitForSelector('#plan-missing');
    check('planner: missing inputs listed plainly', /kg of N or kg of fertiliser/.test(await fp.textContent('#plan-missing')) && /field size/.test(await fp.textContent('#plan-missing')));
    await fp.click('#plan-back'); await fp.click('#plan-guide');
    const pick = async (sel, v) => { await fp.selectOption(sel, v); await fp.waitForTimeout(60); };
    await pick('#guide-state', 'Tamil Nadu'); await pick('#guide-district', 'Coimbatore'); await pick('#guide-crop', 'Maize');
    await fp.waitForSelector('#guide-season');
    await fp.click('#guide-find');
    await fp.waitForSelector('#plan-need-season');
    await fp.click('#guide-season [data-v="kharif"]');
    await fp.click('#guide-irr [data-v="irrigated"]'); await fp.fill('#guide-area', '1'); await fp.click('#guide-unit [data-v="ha"]');
    await fp.click('#guide-find');
    await fp.waitForSelector('#plan-product-kg');
    const whenTxt = await fp.textContent('#plan-when');
    check('planner: Coimbatore kharif maize – district GFR 165 kg N/ha with TNAU timing (¼ basal, ½ day 25, ¼ day 45) as urea', /358\.7 kg/.test(await fp.textContent('#plan-product-kg')) && /Basal, before sowing.*41\.3 kg N/.test(whenTxt) && /25th day.*82\.5 kg N/.test(whenTxt) && /GFRdistrictwise/.test(await fp.innerHTML('#plan-result')) && /agri_maize_irrigated_maize/.test(await fp.innerHTML('#plan-result')), whenTxt);
    await pick('#guide-state', 'Andhra Pradesh'); await pick('#guide-district', 'Guntur'); await pick('#guide-crop', 'Rice');
    await fp.waitForSelector('#guide-fym');
    await fp.click('#guide-fym [data-v="yes"]'); await fp.click('#guide-find');
    await fp.waitForSelector('#plan-n-only');
    check('planner: Guntur rice asks about manure; 85 − 24 = 61 kg N/ha; no timing or product invented', /61 kg N\/ha|minus 24 kg N/.test(await fp.textContent('#plan-applicability')) && /61\.0 kg of nitrogen/.test(await fp.textContent('#plan-n-only')) && /Not given by the source/.test(await fp.textContent('#plan-result')));
    await pick('#guide-state', 'Maharashtra'); await pick('#guide-district', 'Akola');
    check('planner: crops without data for a district are not offered (Akola: no sugarcane/maize values)', !(await fp.locator('#guide-crop option').allTextContents()).some((x) => /Sugarcane|Maize/.test(x)));
    await fp.click('#plan-back'); await fp.click('#plan-guide');
    await fp.click('#guide-find');
    await fp.waitForSelector('#plan-no-rule');
    check('planner: nothing chosen / no matching rule → clear next step, no dose', /No checked official recommendation/.test(await fp.textContent('#plan-no-rule')) && /local agriculture office/.test(await fp.textContent('#plan-no-rule')) && (await fp.locator('#plan-product-kg').count()) === 0);
    // kit guide + help
    await fp.goto(BASE + '#kit');
    await fp.waitForSelector('#f-kit-sheet');
    check('farmer: printable kit guide is bilingual', /What is in the kit/.test(await fp.textContent('#f-kit-sheet')) && /किट में क्या है/.test(await fp.textContent('#f-kit-sheet')));
    await fp.goto(BASE + '#example');
    await fp.waitForFunction(() => document.querySelector('#ex-blue')?.textContent !== '—');
    await fp.click('#f-lang');
    await fp.waitForFunction(() => document.querySelector('#ex-blue')?.textContent !== '—');
    check('farmer: real-sample label in Hindi', (await fp.textContent('#ex-title')).trim() === '0 ppm मिलाए गए KNO₃ से तैयार (कंट्रोल)');
    await fp.click('#f-lang');

    /* ---- final-review features: evidence page, provenance, share, stale reading, box off the paper ---- */
    await fp.goto(BASE + '#home'); await fp.waitForSelector('#f-evidence-link');
    await fp.click('#f-evidence-link');
    await fp.waitForSelector('#f-evidence');
    const evTxt = await fp.textContent('#f-evidence');
    check('evidence page: plain questions, experiments and limits, no unverified numbers', /What did the team build/.test(evTxt) && /limit/i.test(evTxt) && !/239\.3|2\.0729|1\.0126|100\.39/.test(evTxt));
    await fp.click('#f-lang');
    check('evidence page in Hindi', /टीम ने क्या बनाया/.test(await fp.textContent('#f-evidence')));
    await fp.click('#f-lang');
    await fp.goto(BASE + '#help'); await fp.waitForSelector('#f-open-evidence');
    check('help: offline/privacy and install sections, link to evidence', /Internet and privacy/.test(await fp.textContent('main')));
    await fp.goto(BASE + '#example'); await fp.waitForSelector('#f-provenance');
    check('real sample: provenance (photo, paper, measured) available', /iPhone 14/.test(await fp.textContent('#f-provenance')));
    // share on a real result
    await fp.click('#f-tab-test');
    if (await fp.locator('#f-restart').count()) await fp.click('#f-restart');
    await fp.click('#f-next'); await fp.click('#f-next');
    await fp.waitForSelector('#f-choose', { state: 'attached' });
    await fp.setInputFiles('#f-choose', new URL('../assets/soil-probe-control-0ppm.png', import.meta.url).pathname);
    await fp.waitForFunction(() => document.querySelector('#tp0-blue')?.textContent !== '—');
    // replace the photo with one that cannot be read: no old reading may stay on screen
    check('one photo at a time: picker hidden until the photo is removed', (await fp.locator('#f-choose').count()) === 0);
    await fp.click('#f-remove-0');
    await fp.setInputFiles('#f-choose', heic);
    await fp.waitForSelector('#f-decode-error');
    check('failed upload (HEIC) leaves no previous reading and Next stays off', (await fp.locator('#tp0-blue').count()) === 0 && (await fp.locator('#f-confirm-0').count()) === 0 && await fp.locator('#f-next').isDisabled());
    await fp.setInputFiles('#f-choose', new URL('../assets/soil-probe-control-0ppm.png', import.meta.url).pathname);
    await fp.waitForSelector('#f-confirm-0'); await fp.click('#f-confirm-0'); await fp.click('#f-next');
    await fp.waitForSelector('#f-share');
    await fc.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
    await fp.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
    await fp.click('#f-share');
    await fp.waitForFunction(() => document.querySelector('#f-share-msg')?.textContent);
    const clip = await fp.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    check('share result: copies a plain summary (colour values, not a concentration)', /Soil Probe result/.test(clip || await fp.textContent('#f-share-msg')) && !/mg\/L|ppm/.test(clip), clip);
    // box on the background (grey, not glowing) → not on paper
    await fp.click('#f-retake').catch(() => {});
    if (await fp.locator('#f-restart').count()) { await fp.click('#f-restart'); await fp.click('#f-next'); await fp.click('#f-next'); }
    await fp.waitForSelector('#f-choose', { state: 'attached' });
    const bg = new URL('farmer-background.png', OUT).pathname;
    await writeFile(bg, encodePng(400, 300, () => [120, 118, 128]));
    await fp.setInputFiles('#f-choose', bg);
    await fp.waitForSelector('#f-confirm-0'); await fp.click('#f-confirm-0'); await fp.click('#f-next');
    await fp.waitForSelector('#f-cause');
    check('box on the background (no glowing paper) → "not on the glowing paper", no plan', /not on the glowing paper/.test(await fp.textContent('#f-cause')) && (await fp.locator('#f-plan-from-result').count()) === 0, await fp.textContent('#f-cause'));
    await fc.close();
  }


  /* ================= CAMERA CORRECTION (reference card) ================= */
  {
    // Synthetic photos laid out like the placement guide: strip left, Dim/Medium/Bright on the right.
    const W = 400, H = 300;
    const L = { strip: { x: 48, y: 102, w: 96, h: 96 }, dim: { x: 241, y: 39, w: 78, h: 54 }, medium: { x: 241, y: 123, w: 78, h: 54 }, bright: { x: 241, y: 207, w: 78, h: 54 } };
    const pad = 10;   // drawn areas are larger than the suggested boxes
    const inR = (x, y, b) => x >= b.x - pad && x < b.x + b.w + pad && y >= b.y - pad && y < b.y + b.h + pad;
    const cardPhoto = async (name, { strip = 160, dim = 70, medium = 130, bright = 200, card = true } = {}) => {
      const f = new URL(name, OUT).pathname;
      await writeFile(f, encodePng(W, H, (x, y) => {
        if (inR(x, y, L.strip)) return [10, 60, strip];
        if (card && inR(x, y, L.dim)) return [8, 25, dim];
        if (card && inR(x, y, L.medium)) return [8, 45, medium];
        if (card && inR(x, y, L.bright)) return [8, 70, bright];
        return [6, 7, 10];
      }));
      return f;
    };
    const cc = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 1 });
    const cp = await cc.newPage(); watch(cp);
    const toPhoto = async () => {
      await cp.goto(BASE + '#home'); await cp.reload(); await cp.goto(BASE + '#test'); await cp.waitForSelector('#f-next');
      await cp.click('#f-next'); await cp.click('#f-next');
      await cp.waitForSelector('#f-card-on');
    };
    const runCard = async (file) => {
      await toPhoto();
      if ((await cp.getAttribute('#f-card-on', 'aria-pressed')) !== 'true') await cp.click('#f-card-on');
      await cp.setInputFiles('#f-choose', file);
      await cp.waitForFunction(() => !!document.querySelector('#cc0-box-bright')?.dataset.blue);
      await cp.waitForSelector('#f-cc-msg-0');
    };
    // 1. option and instruction, guide labels
    await toPhoto();
    check('camera: "Use reference card" option in the photo step, off by default', (await cp.getAttribute('#f-card-on', 'aria-pressed')) === 'false' && (await cp.locator('#f-cc-instruction').count()) === 0);
    await cp.click('#f-card-on');
    check('camera: one short instruction and a Dim/Medium/Bright placement guide', (await cp.textContent('#f-cc-instruction')).trim() === 'Place the strip beside the reference card. Keep the strip and all three blue patches visible, then take one photo.'
      && /Dim[\s\S]*Medium[\s\S]*Bright/.test(await cp.innerHTML('#f-cc-guide')) && /Strip/.test(await cp.innerHTML('#f-cc-guide')));
    // 2. real photo, no measured card yet → uncorrected
    const good = await cardPhoto('cc-good.png');
    await runCard(good);
    check('camera: four labelled boxes suggested on the photo', (await cp.locator('.mb-box').count()) === 4 && /Strip/.test(await cp.textContent('#cc0-box-strip')) && /Bright/.test(await cp.textContent('#cc0-box-bright')));
    const v = async (k) => Number(await cp.getAttribute(`#cc0-box-${k}`, 'data-blue'));
    check('camera: strip and patches measured from the inner box area (strip 160, Dim 70, Medium 130, Bright 200)', (await v('strip')) === 160 && (await v('dim')) === 70 && (await v('medium')) === 130 && (await v('bright')) === 200,
      `${await v('strip')} ${await v('dim')} ${await v('medium')} ${await v('bright')}`);
    check('camera: real photo without a calibrated card → explains correction needs a calibrated card', /needs a calibrated reference card/.test(await cp.textContent('#f-cc-msg-0')));
    await cp.click('#f-confirm-0'); await cp.click('#f-next');
    await cp.waitForSelector('#f-cc');
    check('camera: result labels Raw blue / Raw green and "Uncorrected", no corrected value', /Raw blue/.test(await cp.textContent('#f-colours')) && /Uncorrected/.test(await cp.textContent('#f-cc')) && (await cp.locator('#f-corrected-blue').count()) === 0);
    // 3. Lab Studio: validate and save a card profile (same device)
    await cp.goto(BASE + 'lab.html#camera'); await cp.waitForSelector('#cc-card-save');
    await cp.fill('#cc-card-id', 'CARD-TEST'); await cp.fill('#cc-ref-dim', '100'); await cp.fill('#cc-ref-medium', '50'); await cp.fill('#cc-ref-bright', '150');
    await cp.click('#cc-card-save');
    check('lab camera: out-of-order reference values refused', /increase: Dim < Medium < Bright/.test(await cp.textContent('#cc-card-msg')) && (await cp.locator('#cc-card-list').count()) === 0);
    await cp.fill('#cc-ref-dim', '50'); await cp.fill('#cc-ref-medium', '100');
    await cp.click('#cc-card-save');
    await cp.waitForSelector('#cc-card-list');
    check('lab camera: valid card saved locally and marked in use', /CARD-TEST/.test(await cp.textContent('#cc-card-list')) && /in use/.test(await cp.textContent('#cc-card-list')));
    await cp.setInputFiles('#cc-lab-file', good);
    await cp.waitForFunction(() => document.querySelector('#cc-lab-status')?.textContent === 'corrected');
    check('lab camera: numeric diagnostics with corrected blue (160 → 100 + 30/70 × 50 = 121.43)', /121\.43 \(medium-bright\)/.test(await cp.textContent('#cc-lab-corrected')), await cp.textContent('#cc-lab-corrected'));
    await cp.selectOption('#cc-lab-card', '');
    check('lab camera: without a card profile → raw readings and "needs a calibrated card"', (await cp.textContent('#cc-lab-status')) === 'no_profile' && /needs a calibrated card/.test(await cp.textContent('#cc-lab')));
    // 4. farmer: corrected
    await runCard(good);
    check('camera: live message says corrected', /Corrected with the reference card/.test(await cp.textContent('#f-cc-msg-0')));
    // zoom is display only
    const before = [await v('strip'), await v('dim'), await v('medium'), await v('bright')].join();
    await cp.click('#cc0-zoom-3'); await cp.waitForTimeout(150);
    await cp.setViewportSize({ width: 390, height: 700 }); await cp.waitForTimeout(150);
    check('camera: zoom and screen size do not change the readings', [await v('strip'), await v('dim'), await v('medium'), await v('bright')].join() === before);
    await cp.click('#cc0-zoom-fit'); await cp.setViewportSize({ width: 360, height: 740 });
    check('camera: phone photo step has no sideways scrolling', (await overflow(cp)) <= 0);
    await cp.screenshot({ path: new URL('camera-phone-photo.png', OUT).pathname, fullPage: true });
    await cp.click('#f-confirm-0'); await cp.click('#f-next');
    await cp.waitForSelector('#f-corrected-blue');
    check('camera: result shows corrected blue 121.4 in digital units, raw values kept, card ID', (await cp.textContent('#f-corrected-blue')) === '121.4' && (await cp.textContent('#f-mean-blue')) === '160.0' && /CARD-TEST/.test(await cp.textContent('#f-cc')) && /not a nitrate amount/.test(await cp.textContent('#f-cc')));
    check('camera: no concentration from corrected blue, no fertiliser dose', (await cp.locator('#f-value').count()) === 0 && /never used for a fertiliser dose|not used for fertiliser|dose/i.test(await cp.textContent('#f-no-dose')));
    await cp.click('#f-lang');
    check('camera: result in Hindi', /सुधरा हुआ नीला/.test(await cp.textContent('#f-cc')) && /कच्चा नीला/.test(await cp.textContent('#f-colours')));
    await cp.click('#f-lang');
    await cp.fill('#f-field', 'Card field'); await cp.click('#f-save'); await cp.waitForSelector('#f-saved');
    const saved = await cp.evaluate(() => JSON.parse(localStorage.getItem('soilprobe.farmer.results.v1'))[0].correction);
    check('camera: saved with status, card ID, raw strip and patch values, corrected blue', saved.status === 'corrected' && saved.cardId === 'CARD-TEST' && saved.rawBlue === 160 && saved.patchBlue.join() === '70,130,200' && Math.abs(saved.correctedBlue - 121.4286) < 0.001, JSON.stringify(saved));
    // old results without the correction field still open
    await cp.evaluate(() => { const k = 'soilprobe.farmer.results.v1'; const a = JSON.parse(localStorage.getItem(k)); a.push({ id: 'old1', date: '2026-11-10T10:00:00Z', field: 'Old field', district: '', state: '', status: 'checking', value: null, units: 'mg/L', profileId: 'x', profileVersion: '1', meanBlue: 200, meanGreen: 80, strips: 1 }); localStorage.setItem(k, JSON.stringify(a)); });
    await cp.goto(BASE + '#home'); await cp.reload(); await cp.goto(BASE + '#results'); await cp.waitForSelector('#f-results');
    const resTxt = await cp.textContent('#f-results');
    check('camera: My Results shows corrected blue; older results still open as Uncorrected', /Corrected blue 121\.4/.test(resTxt) && /Old field/.test(resTxt) && /Uncorrected/.test(resTxt));
    // 5. failures, one short message each
    await runCard(await cardPhoto('cc-clipped.png', { bright: 255 }));
    check('camera: washed-out patch → retake message', /washed out/.test(await cp.textContent('#f-cc-msg-0')) && (await cp.locator('.f-cc-msg').count()) === 1);
    await cp.click('#f-confirm-0'); await cp.click('#f-next'); await cp.waitForSelector('#f-cc');
    check('camera: washed-out patch → result offers a retake', (await cp.locator('#f-retake').count()) === 1 && (await cp.locator('#f-corrected-blue').count()) === 0);
    await runCard(await cardPhoto('cc-outside.png', { strip: 230 }));
    check('camera: strip outside the references → "Strip brightness is outside the reference range."', (await cp.textContent('#f-cc-msg-0')).trim() === 'Strip brightness is outside the reference range.');
    await cp.click('#f-confirm-0'); await cp.click('#f-next'); await cp.waitForSelector('#f-cc');
    check('camera: outside range → no corrected value, no extrapolation and no retake prompt', (await cp.locator('#f-corrected-blue').count()) === 0 && (await cp.locator('#f-retake').count()) === 0);
    await runCard(await cardPhoto('cc-nocard.png', { card: false }));
    check('camera: card missing → check the boxes and card placement', /not found\. Check the boxes/.test(await cp.textContent('#f-cc-msg-0')));
    await cp.click('#f-confirm-0'); await cp.click('#f-next'); await cp.waitForSelector('#f-cc');
    check('camera: card missing → result asks to check the boxes, raw reading still shown', (await cp.locator('#f-cc-check').count()) === 1 && (await cp.textContent('#f-mean-blue')) === '160.0');
    await cp.click('#f-cc-check'); await cp.waitForSelector('#f-card-off');
    await cp.click('#f-card-off');
    await cp.waitForSelector('#tp0-blue');
    await cp.waitForFunction(() => document.querySelector('#tp0-blue')?.textContent !== '—');
    await cp.click('#f-confirm-0'); await cp.click('#f-next'); await cp.waitForSelector('#f-uncorrected');
    check('camera: ordinary colour reading still available, labelled "Uncorrected"', /Uncorrected/.test(await cp.textContent('#f-uncorrected')) && /Mean blue/.test(await cp.textContent('#f-colours')));
    // 6. demo
    await cp.goto(BASE + '#home'); await cp.click('#f-cc-demo-link'); await cp.waitForSelector('#f-cc-corrected');
    check('camera demo: simulation label visible', await cp.locator('#f-sim-label').isVisible() && /SIMULATION/.test(await cp.textContent('#f-sim-label')));
    const demoAt = async (e) => { await cp.locator('#f-exposure').fill(String(e)); await cp.waitForTimeout(80); return { raw: Number(await cp.textContent('#f-cc-raw')), cor: await cp.textContent('#f-cc-corrected'), st: await cp.getAttribute('#f-cc-demo-msg', 'data-status') }; };
    const d1 = await demoAt(0.6), d2 = await demoAt(1), d3 = await demoAt(1.4);
    check('camera demo: raw reading moves with simulated brightness, corrected stays ≈120', d3.raw - d1.raw > 50 && [d1, d2, d3].every((d) => d.st === 'corrected' && Math.abs(Number(d.cor) - 120) < 1.5), JSON.stringify([d1, d2, d3]));
    const d4 = await demoAt(1.9);
    check('camera demo: too bright → washed-out patch, no corrected value', d4.st === 'retake_clipped' && d4.cor === '—');
    check('camera demo: phone layout has no sideways scrolling', (await overflow(cp)) <= 0);
    await demoAt(1);
    await cp.screenshot({ path: new URL('camera-demo-phone.png', OUT).pathname, fullPage: true });
    await cp.click('#f-lang');
    check('camera demo in Hindi with the simulation label', /सिमुलेशन/.test(await cp.textContent('#f-sim-label')));
    await cp.click('#f-lang');
    // simulated values never become a card profile for real photos
    const stored = await cp.evaluate(() => JSON.parse(localStorage.getItem('soilprobe.cards.v1') || '[]'));
    check('camera demo: simulated card is never stored; only the measured card is', stored.length === 1 && stored[0].id === 'CARD-TEST' && stored[0].source === 'measured');
    await cc.close();
  }

  /* ================= LAB STUDIO: dual plots, filename reveal, gating, sources ================= */
  {
    const lc = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const lp = await lc.newPage(); watch(lp);
    await lp.goto(LAB);
    await lp.waitForSelector('#demo-result');
    check('lab: simulated example clearly labelled', /Practice example/.test(await lp.textContent('.demo-strip')) && /Practice example/.test(await lp.textContent('#mode-demo')));
    await lp.click('#mode-experimental');
    await lp.click('.tab >> text=Saved Work');
    const fk = lp.waitForEvent('filechooser');
    await lp.click('summary:has-text("Import")'); await lp.click('text=Restore a backup (JSON)');
    await (await fk).setFiles('/home/user/kno3-final/app-calibrations/KNO3 blue + green - full session backup.json');
    await lp.waitForSelector('text=Restored'); await lp.waitForTimeout(1700);
    await lp.locator('.work-card', { hasText: 'IMG_6004 (blue + green)' }).locator('text=Open').click();
    await lp.waitForSelector('#dual-panel');
    check('lab: active assay and units shown at the top', /KNO₃/.test(await lp.textContent('#assay-name')) && /mg\/L as KNO₃ in the applied solution/.test(await lp.textContent('#assay-units')));
    const fb = await lp.textContent('#dual-blue .fit-ind'), fg = await lp.textContent('#dual-green .fit-ind');
    const mb = await lp.textContent('#dual-blue .fit-mean'), mg = await lp.textContent('#dual-green .fit-mean');
    check('lab: blue plot – individual-strip R² 0.419 and level-mean R² 0.997–0.998 shown separately', /R² = 0\.419 \(individual strips\)/.test(fb) && /R² = 0\.99[78] \(5 levels\)/.test(mb), `${fb} | ${mb}`);
    check('lab: green plot – individual-strip R² 0.436 and level-mean R² 0.977', /R² = 0\.43\d \(individual strips\)/.test(fg) && /R² = 0\.977 \(5 levels\)/.test(mg), `${fg} | ${mg}`);
    check('lab: both plots draw every strip (20 each) and 5 level means', (await lp.locator('#dual-blue circle.pt').count()) === 20 && (await lp.locator('#dual-green circle.pt').count()) === 20);
    check('lab: no "20 chits / papers / strips" text anywhere on the calibration page', !/\b20 (chits?|papers?|pads?|strips?|CQD)\b/i.test(await lp.textContent('body')));
    check('lab: single control level has undefined SD', /undefined \(1 strip\)/.test(await lp.textContent('#dual-blue')));
    let dl = lp.waitForEvent('download');
    await lp.click('#dual-csv');
    const dcsv = await readFile(await (await dl).path(), 'utf8');
    const ref = await readFile('/home/user/kno3-final/per-paper values.csv', 'utf8');
    const refRows = ref.trim().split('\n').slice(1).map((l) => l.split(','));
    const okRows = refRows.every(([c, spot, b, g]) => dcsv.includes(`${c},,${spot},1,${Number(b).toFixed(3)},${Number(g).toFixed(3)},true,false,`));
    check('lab: blue/green export matches the underlying per-strip data', okRows && dcsv.trim().split('\n').length === 21);
    await lp.click('#judging-open');
    await lp.waitForSelector('#judging');
    check('lab: printable judging view with both plots and setup', (await lp.locator('#judging .dual-plot').count()) === 2 && /365 nm UV/.test(await lp.textContent('#judging')));
    await lp.click('#judging-close');
    // prep record calculator
    await lp.click('#prep-panel > summary');
    const pr = lp.locator('#prep-panel .prep-row').nth(1);
    await pr.locator('input[placeholder="stock mg/L"]').fill('2000'); await pr.locator('input[placeholder="added µL"]').fill('80'); await pr.locator('input[placeholder="final mL"]').fill('15');
    check('lab: preparation record computes 10.67 mg/L (not applied until confirmed)', /10\.67 mg\/L/.test(await pr.textContent()) && /R² = 0\.419/.test(await lp.textContent('#dual-blue .fit-ind')));
    // Sources & Protocols
    await lp.click('.tab >> text=Sources & Protocols');
    await lp.waitForSelector('#methods-evidence');
    check('lab: methods & evidence map report claims to the app', /365 nm/.test(await lp.textContent('#methods-evidence')) && /B\/B0/.test(await lp.textContent('#methods-evidence')) && /Green-channel analysis/.test(await lp.textContent('#methods-evidence')));
    check('lab: verified TNAU rules listed with source and review date; unverified sources flagged', /31 states, 745 districts/.test(await lp.textContent('#gfr-summary')) && /Verified crop rules in this build: 3/.test(await lp.textContent('#fert-sources')) && /reviewed 2026-11-15/.test(await lp.textContent('#rule-table')) && /not verified/.test(await lp.textContent('#fert-sources')));
    // Blind checks: status gating and simulated exclusion
    await lp.click('.tab >> text=Blind Checks');
    await lp.waitForSelector('#profile-panel');
    const sel = lp.locator('#profile-panel .profile-status').first();
    await sel.selectOption('checked_standards');
    await lp.waitForSelector('#profile-panel .notice');
    check('lab: "Checked with standards" refused without blind-check evidence', (await sel.inputValue()) === 'experimental' && /needs: At least 6 blind checks/.test(await lp.textContent('#profile-panel')));
    check('lab: fertiliser link shown as not allowed with missing evidence', /Fertiliser link: not allowed/.test(await lp.textContent('#profile-panel')) && /Nitrate selectivity/.test(await lp.textContent('#profile-panel')));
    const blindTxt = await lp.textContent('#blind-table');
    check('lab: simulated example never appears in blind checks', !/DEMO|Simulated/.test(blindTxt));
    await lc.close();
  }

  /* ================= filename reveal never changes the prediction ================= */
  {
    const rc = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const rp = await rc.newPage(); watch(rp);
    await rp.goto(LAB);
    await rp.waitForSelector('#demo-result');
    await rp.click('#mode-experimental');
    await rp.click('.tab >> text=Saved Work');
    const fk = rp.waitForEvent('filechooser');
    await rp.click('summary:has-text("Import")'); await rp.click('text=Restore a backup (JSON)');
    await (await fk).setFiles('/home/user/kno3-final/app-calibrations/KNO3 blue + green - full session backup.json');
    await rp.waitForSelector('text=Restored'); await rp.waitForTimeout(1700);
    await rp.locator('.work-card', { hasText: 'IMG_6004 (blue + green)' }).locator('text=Open').click();
    await rp.click('.tab >> text=Blind Checks');
    await rp.waitForSelector('#cal-pick');
    const std = new URL('std_20ppm.png', OUT).pathname;
    await writeFile(std, encodePng(1200, 900, (x, y) => (x >= 450 && x < 750 && y >= 300 && y < 600 ? [25, 85, 197] : [10, 10, 12])));
    await rp.fill('#unknown-sid', 'Std check');
    await rp.setInputFiles('#unknown-files', std);
    await rp.click('text=Confirm box');
    await rp.click('#unknown-run');
    await rp.waitForSelector('[id^="reveal-fn-"]');
    const before = (await rp.textContent('.card-result .result-value')).trim();
    await rp.click('[id^="reveal-fn-"]');
    await rp.waitForSelector('[id^="fn-known-"]');
    const after = (await rp.textContent('.card-result .result-value')).trim();
    check('lab: filename known value revealed after prediction; stored estimate unchanged', before === after && /Known \(from filename\) 20/.test(await rp.textContent('[id^="fn-known-"]')), `${before} → ${after}`);
    check('lab: revealed filename value scored in the blind-check table', /from filename/.test(await rp.textContent('#blind-table')));
    await rc.close();
  }

  /* ================= public site contains only the farmer app ================= */
  {
    const { readdir } = await import('node:fs/promises');
    const files = await readdir(new URL('../site/', import.meta.url));
    const idx = await readFile(new URL('../site/index.html', import.meta.url), 'utf8');
    const labPage = await readFile(new URL('../site/lab.html', import.meta.url), 'utf8');
    check('public site: Farmer App at index.html, IRIS Lab Studio at lab.html; farmer page carries no Lab code', files.includes('lab.html') && !/labPanels|profilePanel|Export for farmer app/.test(idx) && /labPanels/.test(labPage), files.join(','));
    // seed + menu
    const sc = await browser.newContext({ viewport: { width: 1280, height: 900 }, seed: true });
    const sp = await sc.newPage(); watch(sp);
    await sp.goto(BASE);
    await sp.waitForSelector('#f-cover');
    await sp.click('#f-menu');
    check('farmer menu offers Farmer app and IRIS · Lab Studio', /Farmer app/.test(await sp.textContent('#f-menu-list')) && /IRIS · Lab Studio/.test(await sp.textContent('#f-menu-list')));
    await sp.click('#f-menu-iris');
    await sp.waitForSelector('.level-table');
    check('IRIS Lab Studio opens on a new calibration: no old curves, only the 0 ppm control and how-to', (await sp.locator('#dual-panel').count()) === 0 && (await sp.locator('.level-table tr.level-row').count()) === 1 && /Add paper photo/.test(await sp.textContent('main')));
    await sp.click('.tab >> text=Saved Work');
    check('no previous calibrations in Saved Work', !/IMG_6004/.test(await sp.textContent('main')));
    await sp.click('#lab-menu'); await sp.click('#lab-menu-farmer');
    await sp.waitForSelector('#f-cover');
    check('Lab Studio menu returns to the Farmer app', true);
    await sc.close();
  }
  /* ---------- offline: public site served as a website, service worker, then network off ---------- */
  {
    const SITE_DIR = process.env.SITE_DIR || 'site';
    const sport = PORT + 7;
    const ss = spawn(process.execPath, [new URL('./serve.mjs', import.meta.url).pathname, String(sport), SITE_DIR], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 600));
    const SB = `http://localhost:${sport}/`;
    const oc = await browser.newContext({ viewport: { width: 360, height: 740 } });
    const outside = [];
    oc.on('request', (r) => { if (!r.url().startsWith(SB) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) outside.push(r.url()); });
    const op2 = await oc.newPage(); watch(op2);
    await op2.goto(SB);
    await op2.waitForSelector('#f-cover');
    await op2.evaluate(async () => { await navigator.serviceWorker.ready; });
    await op2.goto(SB + 'lab.html'); await op2.waitForSelector('main');
    await op2.goto(SB); await op2.waitForSelector('#f-cover');
    await oc.setOffline(true);
    await op2.reload(); await op2.waitForSelector('#f-cover');
    await op2.goto(SB + '#example');
    await op2.waitForFunction(() => document.querySelector('#ex-blue')?.textContent !== '—');
    const exOk = Number(await op2.textContent('#ex-blue')) > 0;
    await op2.goto(SB + 'lab.html'); await op2.waitForSelector('main');
    const labOk = /Lab Studio|Calibration/i.test(await op2.textContent('body'));
    check(`offline (${SITE_DIR}): after one visit, Farmer app, real sample and Lab Studio open with the network off`, exOk && labOk);
    check(`privacy (${SITE_DIR}): no requests outside the site`, outside.length === 0, outside.join(', '));
    await oc.close(); ss.kill();
  }
  check('no page or console errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} end-to-end checks passed`);
process.exit(failed.length ? 1 : 0);
