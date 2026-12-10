import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HA_PER_ACRE, planGuide, gfrDistricts, gfrStates, matchRule, planFromCard, planFromRule, productForN, type CropRule, type ShcInput } from '../src/core/fertiliser.js';
import { canDriveDose, canShowNumber, statusMissing, type PublishedProfile } from '../src/core/profile.js';
import { decideResult } from '../src/core/farmerResult.js';
import { channelSeries, dualCsv, preparedConcentration } from '../src/core/dual.js';
import { parseKnownFromFilename } from '../src/core/predict.js';
import { newPaperSession, setExcluded } from '../src/core/session.js';
import type { RoiStats, StandardRow } from '../src/core/types.js';
import { missingKeys } from '../src/farmer/i18n.js';
import { PUBLISHED_PROFILES } from '../src/farmer/publishedProfiles.js';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const card = (o: Partial<ShcInput>): ShcInput => ({ crop: 'x', rate: null, rateBasis: null, ratePer: null, productNPct: null, productName: '', area: null, areaUnit: null, doseMeaning: null, alreadyAppliedN: null, officialSplits: null, ...o });

test('maths example: 23 kg N as urea (46% N) = 50 kg urea', () => {
  near(productForN(23, 46), 50);
  const r = planFromCard(card({ rate: 23, rateBasis: 'N', ratePer: 'field', productNPct: 46, productName: 'Urea', area: 1, areaUnit: 'acre', doseMeaning: 'next' }));
  assert.ok(r.ok);
  near(r.kgNField, 23); near(r.kgProductField!, 50);
});

test('per-hectare card rate converted to a field in acres', () => {
  const r = planFromCard(card({ rate: 120, rateBasis: 'N', ratePer: 'ha', productNPct: 46, area: 2, areaUnit: 'acre', doseMeaning: 'total', alreadyAppliedN: 0, officialSplits: 3 }));
  near(r.fieldHa, 2 * HA_PER_ACRE);
  near(r.kgNField, 120 * 2 * HA_PER_ACRE);
  near(r.kgProductField!, (120 * 2 * HA_PER_ACRE) / 0.46);
  near(r.perAcre.kgN, 120 * HA_PER_ACRE);
  assert.equal(r.applications.length, 3);
  near(r.applications[0].kgN * 3, r.kgNField);
});

test('per-acre rate and hectare field; season total minus N already applied', () => {
  const r = planFromCard(card({ rate: 40, rateBasis: 'N', ratePer: 'acre', productNPct: 46, area: 1, areaUnit: 'ha', doseMeaning: 'total', alreadyAppliedN: 30 }));
  near(r.kgNField, 40 / HA_PER_ACRE - 30);
  assert.ok(r.missing.includes('splits'), 'no official split entered: schedule must be asked for');
});

test('"next dose" is never reduced by N already applied', () => {
  const r = planFromCard(card({ rate: 25, rateBasis: 'N', ratePer: 'field', productNPct: 46, area: 1, areaUnit: 'acre', doseMeaning: 'next', alreadyAppliedN: 20 }));
  near(r.kgNField, 25);
});

test('card rate given as kg of product is converted with the confirmed grade', () => {
  const r = planFromCard(card({ rate: 260, rateBasis: 'product', ratePer: 'ha', productNPct: 46, area: 1, areaUnit: 'ha', doseMeaning: 'next' }));
  near(r.kgNField, 119.6); near(r.kgProductField!, 260);
  const miss = planFromCard(card({ rate: 260, rateBasis: 'product', ratePer: 'ha', area: 1, areaUnit: 'ha', doseMeaning: 'next' }));
  assert.equal(miss.ok, false); assert.ok(miss.missing.includes('grade'));
});

test('missing inputs are listed and nothing is calculated', () => {
  const r = planFromCard(card({ rate: 50 }));
  assert.equal(r.ok, false);
  for (const k of ['rateBasis', 'ratePer', 'area', 'areaUnit', 'doseMeaning']) assert.ok(r.missing.includes(k as never), k);
});

test('N versus product mix-ups produce a warning', () => {
  const big = planFromCard(card({ rate: 500, rateBasis: 'N', ratePer: 'ha', productNPct: 46, area: 1, areaUnit: 'ha', doseMeaning: 'next' }));
  assert.ok(big.warnings.includes('n_rate_looks_like_product'));
  const small = planFromCard(card({ rate: 5, rateBasis: 'product', ratePer: 'ha', productNPct: 46, area: 1, areaUnit: 'ha', doseMeaning: 'next' }));
  assert.ok(small.warnings.includes('product_rate_looks_like_n'));
});

test('crop rules: unknown crops get no rule; unverified rules are ignored; matching respects irrigation', () => {
  assert.equal(matchRule({ state: 'Punjab', district: 'Ludhiana', crop: 'Wheat', irrigation: 'irrigated' }).reason, 'no_rule');
  const rule: CropRule = { id: 't', state: 'Testland', districts: 'all', crop: 'Maize', season: null, irrigation: 'irrigated', kgNPerHa: 100, product: { name: 'Urea', nPct: 46 },
    splits: [{ fraction: 0.25, timing: null, placement: null }, { fraction: 0.75, timing: null, placement: null }], generalSchedule: true, applicability: 'test',
    sources: [{ title: 'T', url: 'https://example.org', section: 's', published: null, reviewed: '2026-01-01' }] };
  assert.equal(matchRule({ state: 'testland', district: 'Any', crop: 'maize', irrigation: 'irrigated' }, [rule]).reason, 'match');
  assert.equal(matchRule({ state: 'testland', district: 'Any', crop: 'maize', irrigation: 'unknown' }, [rule]).reason, 'need_irrigation');
  assert.equal(matchRule({ state: 'testland', district: 'Any', crop: 'maize', irrigation: 'irrigated' }, [{ ...rule, sources: [{ ...rule.sources[0], reviewed: null }] }]).reason, 'no_rule');
  const p = planFromRule(rule, 2, 'ha', 50);
  near(p.kgNField, 150); near(p.applications[0].kgN, 50); near(p.applications[1].kgProduct!, 150 / 0.46);
});

function prof(over: Partial<PublishedProfile> = {}): PublishedProfile {
  return { ...PUBLISHED_PROFILES[0], ...over };
}
const stats = (b: number, g: number, n = 5000, clip = 0): RoiStats => ({ pixelCount: n, meanR: 20, meanG: g, meanB: b, sdB: 3, clippedBluePct: clip, sdG: 2, clippedGreenPct: 0, roi: { x: 0, y: 0, w: 1, h: 1 } });

test('published farmer profile is experimental: no number, never a dose', () => {
  const p = PUBLISHED_PROFILES[0];
  assert.equal(p.status, 'experimental');
  assert.equal(canShowNumber(p).ok, false);
  assert.equal(canDriveDose(p).ok, false);
});

test('farmer decision: experimental profile → "still being checked" with real colour means, no value', () => {
  const d = decideResult([stats(238.3, 105)], prof());
  assert.equal(d.state, 'checking'); assert.equal(d.value, null);
  near(d.meanBlue!, 238.3); near(d.meanGreen!, 105);
});

test('farmer decision: photo problems are attributed to one cause', () => {
  assert.equal(decideResult([stats(10, 5)], prof()).issues[0], 'too_dark');
  assert.equal(decideResult([stats(250, 100, 5000, 30)], prof()).cause, 'quality');
  assert.equal(decideResult([stats(200, 90, 100)], prof()).cause, 'area');
  assert.equal(decideResult([stats(200, 90)], null).state, 'no_profile');
});

test('farmer decision: a checked profile gives a number in range and refuses out-of-range signals', () => {
  const checked = prof({ status: 'checked_standards', blind: { n: 8, levels: 4, withinTolerance: 8, tolerancePct: 5 } });
  const inRange = decideResult([stats(235.304 - 1.936 * 20, 90)], checked);
  assert.equal(inRange.state, 'ready'); near(inRange.value!, 20, 0.05);
  const out = decideResult([stats(120, 50)], checked);
  assert.equal(out.state, 'outside'); assert.equal(out.side, 'above'); assert.equal(out.value, null);
  // high R² from averages alone is not evidence: zero blind checks keeps it unchecked
  assert.ok(statusMissing({ ...checked, blind: { n: 0, levels: 0, withinTolerance: 0, tolerancePct: 5 } }).length > 0);
});

test('a strip result can only drive a dose with every evidence item and a reviewed soil method', () => {
  const full = prof({ status: 'reviewed_soil_method', soilMethod: '2 M KCl, 1:10', blind: { n: 10, levels: 5, withinTolerance: 10, tolerancePct: 5 },
    dose: { nitrateSelectivity: true, soilExtractPerformance: true, validatedReportableRange: true, extractionConversion: true, localCropRecommendation: true } });
  assert.equal(canDriveDose(full).ok, true);
  assert.equal(canDriveDose({ ...full, dose: { ...full.dose, nitrateSelectivity: false } }).ok, false);
  assert.equal(canDriveDose({ ...full, status: 'checked_standards' }).ok, false);
});

function row(c: number, prep: string, b: number, g: number, id: string): StandardRow {
  return { id, photoId: id, source: 'csv', importedValue: b, importedValueKind: 'blue_uncorrected', importedChannels: { blue: b, green: g }, createdAt: '', standardId: id, concentration: c, prepId: prep, role: 'standard', excluded: false, exclusionHistory: [], notes: '' };
}

test('dual series: repeat photos of one strip are one replicate; SD undefined with one strip; excluded strips keep their reason', () => {
  const s = newPaperSession('kno3');
  s.standards = [row(0, 'C1', 240, 100, 'a'), row(10, 'P1', 220, 90, 'b'), row(10, 'P1', 222, 92, 'b2'), row(10, 'P2', 210, 86, 'c'), row(20, 'P1', 200, 80, 'd'), row(20, 'P2', 150, 60, 'e')];
  s.standards[5] = setExcluded(s.standards[5], true, 'smudged drop');
  const blue = channelSeries(s, 'blue');
  const p1 = blue.pads.find((p) => p.concentration === 10 && p.prepId === 'P1')!;
  assert.equal(p1.nPhotos, 2); near(p1.value, 221);
  const l10 = blue.levels.find((l) => l.concentration === 10)!;
  assert.equal(l10.n, 2);
  assert.ok(Number.isNaN(blue.levels.find((l) => l.concentration === 0)!.sd));
  const ex = blue.pads.find((p) => p.excluded)!;
  assert.equal(ex.reason, 'smudged drop');
  assert.equal(blue.levels.find((l) => l.concentration === 20)!.n, 1);
  assert.equal(blue.individual!.n, 4);
  const green = channelSeries(s, 'green');
  near(green.pads.find((p) => p.concentration === 10 && p.prepId === 'P1')!.value, 91);
  const csv = dualCsv(s);
  assert.ok(csv.includes('10,,P1,2,221.000,91.000,true,false,'));
  assert.ok(csv.includes('smudged drop'));
});

test('preparation record: 80 µL of 2,000 mg/L stock in 15.00 mL = 10.67 mg/L', () => {
  near(Math.round(preparedConcentration(2000, 80, 15) * 100) / 100, 10.67);
});

test('known value parsed from filenames (scoring only)', () => {
  assert.equal(parseKnownFromFilename('std_25ppm.jpg'), 25);
  assert.equal(parseKnownFromFilename('known-10.5.png'), 10.5);
  assert.equal(parseKnownFromFilename('KNO3 40 mgL.jpg'), 40);
  assert.equal(parseKnownFromFilename('IMG_6004.png'), null);
});

test('every farmer string exists in English and Hindi', () => {
  const m = missingKeys();
  assert.deepEqual(m, { en: [], hi: [] });
});

test('TNAU irrigated maize (Tamil Nadu): 250 kg N/ha in ¼ basal, ½ on day 25, ¼ on day 45 – matches the source urea amounts', () => {
  const m = matchRule({ state: 'tamil nadu', district: 'Coimbatore', crop: 'corn', irrigation: 'irrigated' });
  assert.equal(m.reason, 'match');
  const p = planFromRule(m.rule!, 1, 'ha', 0);
  near(p.kgNField, 250);
  assert.deepEqual(p.applications.map((a) => Math.round(a.kgProduct!)), [136, 272, 136]); // "136 kg urea/ha", "272 kg urea/ha", "136 kg urea/ha"
  assert.equal(matchRule({ state: 'Tamil Nadu', district: 'Salem', crop: 'Maize', irrigation: 'rainfed' }).reason, 'no_rule');
  const acre = planFromRule(m.rule!, 1, 'acre', 20);
  near(acre.kgNField, 250 * HA_PER_ACRE - 20);
});

test('TNAU rice: asks for the variety type; hybrid 175 and medium/long 150 kg N/ha in four equal splits; no product named', () => {
  const ask = matchRule({ state: 'Tamil Nadu', district: 'Thanjavur', crop: 'paddy', irrigation: 'irrigated' });
  assert.equal(ask.reason, 'need_variant'); assert.equal(ask.variants.length, 2);
  const hy = matchRule({ state: 'Tamil Nadu', district: 'Thanjavur', crop: 'धान', irrigation: 'irrigated', variant: 'hybrid' });
  assert.equal(hy.rule!.kgNPerHa, 175);
  const p = planFromRule(hy.rule!, 2, 'ha', 0);
  assert.equal(p.applications.length, 4); near(p.applications[0].kgN, 87.5); assert.equal(p.kgProductField, null);
  assert.equal(matchRule({ state: 'Tamil Nadu', district: 'x', crop: 'rice', irrigation: 'irrigated', variant: 'medium_long' }).rule!.kgNPerHa, 150);
});

test('district GFR table: values read from the official PDF (spot checks against Annexure 1)', () => {
  assert.equal(gfrStates().length, 31);
  assert.equal(gfrStates().reduce((n, s) => n + gfrDistricts(s).length, 0), 745);
  const r = (state: string, district: string, crop: 'Rice' | 'Wheat' | 'Maize' | 'Sugarcane', season: 'kharif' | 'rabi' | '' = '', fym: 'yes' | 'no' = 'no') =>
    planGuide({ state, district, crop, season, irrigation: 'irrigated', fym });
  assert.equal(r('Punjab', 'Amritsar', 'Wheat').kgNPerHa, 100);
  assert.equal(r('Bihar', 'Araria', 'Sugarcane').kgNPerHa, 130);
  assert.equal(r('Maharashtra', 'Chhatrapati Sambhajinagar', 'Rice').kgNPerHa, 75);
  assert.equal(r('West Bengal', '24 Paraganas North', 'Wheat').kgNPerHa, 85);
  assert.equal(r('Maharashtra', 'Akola', 'Sugarcane').reason, 'no_rule'); // "-" = data not available
  assert.equal(r('Tamil Nadu', 'Coimbatore', 'Maize').reason, 'need_season');
});

test('district GFR + TNAU timing: Coimbatore kharif maize 165 kg N/ha split ¼, ½, ¼ as urea', () => {
  const p = planGuide({ state: 'Tamil Nadu', district: 'Coimbatore', crop: 'Maize', season: 'kharif', irrigation: 'irrigated', fym: 'no' });
  assert.equal(p.reason, 'match'); assert.equal(p.kgNPerHa, 165);
  const plan = planFromRule(p.rule!, 1, 'ha', 0);
  near(plan.applications[0].kgN, 41.25); near(plan.applications[1].kgN, 82.5);
  assert.equal(p.rule!.product!.nPct, 46);
  const rainfed = planGuide({ state: 'Tamil Nadu', district: 'Coimbatore', crop: 'Maize', season: 'kharif', irrigation: 'rainfed', fym: 'no' });
  assert.equal(rainfed.rule!.splits, null, 'TNAU schedule is for irrigated maize only');
});

test('farmyard manure credit asked only where the source gives one (Andhra Pradesh rice: −24 kg N/ha)', () => {
  const ask = planGuide({ state: 'Andhra Pradesh', district: 'Guntur', crop: 'Rice', season: '', irrigation: 'unknown', fym: '' });
  assert.equal(ask.reason, 'need_fym');
  const yes = planGuide({ state: 'Andhra Pradesh', district: 'Guntur', crop: 'Rice', season: '', irrigation: 'unknown', fym: 'yes' });
  assert.equal(yes.kgNPerHa, 85); assert.equal(yes.kgNPerHaNet, 61);
  assert.equal(planGuide({ state: 'Punjab', district: 'Amritsar', crop: 'Wheat', season: '', irrigation: 'unknown', fym: '' }).reason, 'match');
});

test('farmer decision: a box on the dark background (not on the glowing paper) asks to move the box', () => {
  const bg: RoiStats = { pixelCount: 5000, meanR: 30, meanG: 32, meanB: 40, sdB: 2, clippedBluePct: 0, sdG: 2, clippedGreenPct: 0, roi: { x: 0, y: 0, w: 1, h: 1 } };
  const d = decideResult([bg], prof());
  assert.equal(d.state, 'retake'); assert.deepEqual(d.issues, ['not_on_paper']); assert.equal(d.cause, 'area');
  // a dim but genuine high-concentration paper still passes
  assert.equal(decideResult([stats(120, 50)], prof()).state, 'checking');
});
