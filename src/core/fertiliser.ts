import { GFR, type GfrCrop } from './gfrData.js';
/**
 * Nitrogen fertiliser planner: deterministic unit maths and source-matched crop rules.
 * No AI and no network. A dose is only ever produced from (a) numbers the farmer copies from a
 * Soil Health Card, or (b) a crop rule whose official source was verified and recorded below.
 * Strip readings never enter these functions (see profile.canDriveDose).
 */

/** 1 international acre = 0.40468564224 ha (exact by definition). */
export const HA_PER_ACRE = 0.40468564224;

export type AreaUnit = 'acre' | 'ha';
export type RateBasis = 'N' | 'product';
export type RatePer = 'ha' | 'acre' | 'field';
export type DoseMeaning = 'total' | 'next';

export function areaHa(value: number, unit: AreaUnit): number {
  return unit === 'ha' ? value : value * HA_PER_ACRE;
}

/** kg of product needed to supply `kgN` of nitrogen from a product with `nPct` % N. */
export function productForN(kgN: number, nPct: number): number {
  return kgN / (nPct / 100);
}

/** kg of N in `kgProduct` of a product with `nPct` % N. */
export function nInProduct(kgProduct: number, nPct: number): number {
  return kgProduct * (nPct / 100);
}

/** Convert a rate to the whole field. */
export function toField(rate: number, per: RatePer, fieldHa: number): number {
  if (per === 'field') return rate;
  return per === 'ha' ? rate * fieldHa : rate * (fieldHa / HA_PER_ACRE);
}

export type MissingInput =
  | 'rate' | 'rateBasis' | 'ratePer' | 'area' | 'areaUnit' | 'grade' | 'doseMeaning' | 'alreadyApplied' | 'splits';

export interface ShcInput {
  crop: string;
  rate: number | null;
  rateBasis: RateBasis | null;
  ratePer: RatePer | null;
  /** % N of the product the card names (rateBasis 'product'), or of the product the farmer will buy. */
  productNPct: number | null;
  /** Generic product name, e.g. "Urea". */
  productName: string;
  area: number | null;
  areaUnit: AreaUnit | null;
  /** Card dose = whole-season total, or the next application only. */
  doseMeaning: DoseMeaning | null;
  /** kg of N already applied this season, for the whole field (only used when doseMeaning = total). */
  alreadyAppliedN: number | null;
  /** Number of equal applications, only if the official instruction states it (else left blank). */
  officialSplits: number | null;
}

export interface PlanLine {
  label: string;
  kgN: number;
  kgProduct: number | null;
}

export interface PlanResult {
  ok: boolean;
  missing: MissingInput[];
  warnings: string[];
  fieldHa: number;
  /** Nitrogen still to apply, whole field. */
  kgNField: number;
  kgProductField: number | null;
  perHa: { kgN: number; kgProduct: number | null };
  perAcre: { kgN: number; kgProduct: number | null };
  applications: PlanLine[];
  /** Plain statement of how the card's number was interpreted. */
  interpretation: string;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Soil Health Card path. Calculates only from confirmed inputs; anything missing is listed. */
export function planFromCard(i: ShcInput): PlanResult {
  const missing: MissingInput[] = [];
  const warnings: string[] = [];
  if (!(i.rate !== null && i.rate >= 0)) missing.push('rate');
  if (!i.rateBasis) missing.push('rateBasis');
  if (!i.ratePer) missing.push('ratePer');
  if (!(i.area !== null && i.area > 0)) missing.push('area');
  if (!i.areaUnit) missing.push('areaUnit');
  if (!i.doseMeaning) missing.push('doseMeaning');
  const gradeOk = i.productNPct !== null && i.productNPct > 0 && i.productNPct <= 100;
  if (i.rateBasis === 'product' && !gradeOk) missing.push('grade');
  if (i.doseMeaning === 'total' && i.alreadyAppliedN === null) missing.push('alreadyApplied');
  const empty: PlanResult = { ok: false, missing, warnings, fieldHa: NaN, kgNField: NaN, kgProductField: null, perHa: { kgN: NaN, kgProduct: null }, perAcre: { kgN: NaN, kgProduct: null }, applications: [], interpretation: '' };
  if (missing.length) return empty;
  const fieldHa = areaHa(i.area!, i.areaUnit!);
  const rateField = toField(i.rate!, i.ratePer!, fieldHa);
  let nField = i.rateBasis === 'N' ? rateField : nInProduct(rateField, i.productNPct!);
  // Plausibility: catch N versus product mix-ups (rules of thumb, shown as warnings).
  const nPerHa = nField / fieldHa;
  if (i.rateBasis === 'N' && nPerHa > 350) warnings.push('n_rate_looks_like_product');
  if (i.rateBasis === 'product' && i.productNPct! >= 40 && rateField / fieldHa < 15 && rateField > 0) warnings.push('product_rate_looks_like_n');
  let interp = i.rateBasis === 'N'
    ? `Card value read as ${i.rate} kg of nitrogen (N) per ${i.ratePer}.`
    : `Card value read as ${i.rate} kg of ${i.productName || 'fertiliser product'} (${i.productNPct}% N) per ${i.ratePer} = ${round1(nInProduct(i.rate!, i.productNPct!))} kg N per ${i.ratePer}.`;
  if (i.doseMeaning === 'total') {
    const applied = i.alreadyAppliedN ?? 0;
    interp += ` It is the season total; ${applied} kg N already applied to the field is subtracted.`;
    nField = nField - applied;
    if (nField < 0) { warnings.push('already_applied_exceeds_total'); nField = 0; }
  } else {
    interp += ' It is the dose for the next application, so nothing is subtracted.';
  }
  const kgProductField = gradeOk ? productForN(nField, i.productNPct!) : null;
  const perHaN = nField / fieldHa;
  const perAcreN = perHaN * HA_PER_ACRE;
  const applications: PlanLine[] = [];
  if (i.officialSplits && i.officialSplits >= 1 && Number.isInteger(i.officialSplits)) {
    for (let k = 1; k <= i.officialSplits; k++) {
      const n = nField / i.officialSplits;
      applications.push({ label: `Application ${k} of ${i.officialSplits}`, kgN: n, kgProduct: gradeOk ? productForN(n, i.productNPct!) : null });
    }
  } else if (i.doseMeaning === 'total') {
    missing.push('splits');
  }
  if (!gradeOk) missing.push('grade');
  return {
    ok: true, missing, warnings, fieldHa, kgNField: nField, kgProductField,
    perHa: { kgN: perHaN, kgProduct: gradeOk ? productForN(perHaN, i.productNPct!) : null },
    perAcre: { kgN: perAcreN, kgProduct: gradeOk ? productForN(perAcreN, i.productNPct!) : null },
    applications, interpretation: interp,
  };
}

/* ---------------- source-matched crop rules ---------------- */

export interface RuleSource {
  title: string;
  url: string;
  section: string;
  published: string | null;
  /** Date someone on the team checked the page; null = not yet verified (rule is never used). */
  reviewed: string | null;
}

export interface RuleSplit {
  /** Fraction of the total N (sums to 1). */
  fraction: number;
  timing: { en: string; hi: string } | null;
  placement: { en: string; hi: string } | null;
}

export interface CropRule {
  id: string;
  /** Variety / duration class when one crop has several rules (e.g. hybrid rice). */
  variant?: { id: string; label: { en: string; hi: string } };
  state: string;
  /** District names, or 'all' when the source applies state-wide. */
  districts: string[] | 'all';
  crop: string;
  season: string | null;
  irrigation: 'irrigated' | 'rainfed' | 'any';
  kgNPerHa: number;
  /** Product named by the source (generic), with its N %, or null when the source names none. */
  product: { name: string; nPct: number } | null;
  splits: RuleSplit[] | null;
  /** The source is a general crop schedule rather than a soil-test-based recommendation. */
  generalSchedule: boolean;
  applicability: string;
  sources: RuleSource[];
}

const TNAU_MAIZE: RuleSource = {
  title: 'TNAU Agritech Portal – Maize: Irrigated Maize (Application of Fertilizer)',
  url: 'https://agritech.tnau.ac.in/agriculture/agri_maize_irrigated_maize.html',
  section: 'Application of Fertilizer: "Fertilizer dose: 250:75:75 kg N: P2O5 : K2O/ha. Apply quarter of the dose of N (136 kg urea/ha) … basally before sowing. Place half of the dose of N (272 kg urea/ha) on the 25th day of sowing and remaining quarter of N (136 kg urea/ha) on the 45th day of sowing."',
  published: 'Updated May 2023 (as shown on the page)',
  reviewed: '2026-11-15',
};
const TNAU_RICE: RuleSource = {
  title: 'TNAU Agritech Portal – Rice: Nutrient Management, Main Field (Application of Inorganic Fertilizers)',
  url: 'https://agritech.tnau.ac.in/agriculture/agri_main_feild_%20InOrganic_biofertilizers_Rice.html',
  section: 'Blanket recommendation, used "if the above recommendations [STCR-IPNS, LCC, SSNM] are not able to be followed": medium and long duration varieties 150 kg N/ha; hybrid rice 175 kg N/ha. "Apply N and K in four equal splits viz., basal, tillering, panicle initiation and heading stages."',
  published: 'Updated Jan 2023 (as shown on the page)',
  reviewed: '2026-11-15',
};
const riceSplits: RuleSplit[] = [
  { fraction: 0.25, timing: { en: 'Basal (at planting)', hi: 'बुनियादी खुराक (रोपाई के समय)' }, placement: null },
  { fraction: 0.25, timing: { en: 'Active tillering', hi: 'कल्ले निकलने की अवस्था' }, placement: null },
  { fraction: 0.25, timing: { en: 'Panicle initiation', hi: 'बाली बनने की शुरुआत' }, placement: null },
  { fraction: 0.25, timing: { en: 'Heading', hi: 'बाली निकलने की अवस्था' }, placement: null },
];

/**
 * Verified crop rules (each fetched from its official source and checked on the review date).
 * Only what the source states is filled in; anything else stays null and the app says so.
 */
export const CROP_RULES: CropRule[] = [
  {
    id: 'tn-maize-irrigated-tnau', state: 'Tamil Nadu', districts: 'all', crop: 'Maize', season: null, irrigation: 'irrigated', kgNPerHa: 250,
    // The source gives urea amounts (136 kg urea for a quarter of 250 kg N), which corresponds to urea at 46% N.
    product: { name: 'Urea', nPct: 46 },
    splits: [
      { fraction: 0.25, timing: { en: 'Basal, before sowing (quarter of the N)', hi: 'बुवाई से पहले, बुनियादी खुराक (N का चौथाई)' }, placement: { en: 'Apply basally before sowing, with the P and K', hi: 'बुवाई से पहले P और K के साथ ज़मीन में डालें' } },
      { fraction: 0.5, timing: { en: '25th day after sowing (half of the N)', hi: 'बुवाई के 25वें दिन (N का आधा)' }, placement: { en: '"Place" the dose (the source does not give more detail)', hi: 'खुराक को "रखें" (स्रोत इससे ज़्यादा नहीं बताता)' } },
      { fraction: 0.25, timing: { en: '45th day after sowing (last quarter of the N)', hi: 'बुवाई के 45वें दिन (N का आख़िरी चौथाई)' }, placement: null },
    ],
    generalSchedule: true,
    applicability: 'Irrigated maize in Tamil Nadu (TNAU crop production guide; general schedule, not based on a soil test).',
    sources: [TNAU_MAIZE],
  },
  {
    id: 'tn-rice-medlong-tnau', variant: { id: 'medium_long', label: { en: 'Medium or long duration variety (wet season)', hi: 'मध्यम या लंबी अवधि की किस्म (गीला मौसम)' } },
    state: 'Tamil Nadu', districts: 'all', crop: 'Rice', season: 'Wet season', irrigation: 'irrigated', kgNPerHa: 150, product: null, splits: riceSplits,
    generalSchedule: true,
    applicability: 'Transplanted rice in Tamil Nadu, blanket recommendation used only when STCR-IPNS, Leaf Colour Chart or SSNM advice cannot be followed.',
    sources: [TNAU_RICE],
  },
  {
    id: 'tn-rice-hybrid-tnau', variant: { id: 'hybrid', label: { en: 'Hybrid rice', hi: 'हाइब्रिड धान' } },
    state: 'Tamil Nadu', districts: 'all', crop: 'Rice', season: null, irrigation: 'irrigated', kgNPerHa: 175, product: null, splits: riceSplits,
    generalSchedule: true,
    applicability: 'Transplanted hybrid rice in Tamil Nadu, blanket recommendation used only when STCR-IPNS, Leaf Colour Chart or SSNM advice cannot be followed.',
    sources: [TNAU_RICE],
  },
];

/** Crop names farmers may type, mapped to the rule crop name. */
export const CROP_ALIASES: Record<string, string> = {
  maize: 'Maize', corn: 'Maize', makka: 'Maize', 'मक्का': 'Maize', 'मकई': 'Maize',
  rice: 'Rice', paddy: 'Rice', dhan: 'Rice', 'धान': 'Rice', 'चावल': 'Rice',
};
export function normaliseCrop(c: string): string { const k = c.trim().toLowerCase(); return CROP_ALIASES[k] ?? c.trim(); }

/** Sources identified for checking (not used for any dose until verified and turned into a rule). */
export const SOURCES_TO_VERIFY: RuleSource[] = [
  { title: 'Soil Health Card portal – fertiliser recommendation', url: 'https://soilhealth.dac.gov.in/', section: 'Fertilizer dosage / recommendations', published: null, reviewed: null },
  { title: 'ICAR-IISS – STCR crop-wise recommendations', url: 'https://iiss.icar.gov.in/downloads/stcr%20Crop%20wise%20Recommendations.pdf', section: 'Crop-wise targeted-yield equations', published: null, reviewed: null },
  { title: 'ICAR – district-wise general fertiliser recommendations (GFR)', url: 'https://icar.org.in/', section: 'District-wise GFR for major crops', published: null, reviewed: null },
];

export interface RuleQuery {
  state: string;
  district: string;
  crop: string;
  irrigation: 'irrigated' | 'rainfed' | 'unknown';
  variant?: string;
}

export function matchRule(q: RuleQuery, rules: CropRule[] = CROP_RULES): { rule: CropRule | null; reason: 'match' | 'no_rule' | 'need_irrigation' | 'need_variant'; variants: CropRule['variant'][] } {
  const norm = (s: string) => s.trim().toLowerCase();
  const usable = rules.filter((r) => r.sources.length && r.sources.every((s) => s.reviewed));
  const crop = normaliseCrop(q.crop);
  const cand = usable.filter((r) => norm(r.state) === norm(q.state) && norm(r.crop) === norm(crop)
    && (r.districts === 'all' || r.districts.some((d) => norm(d) === norm(q.district))));
  if (!cand.length) return { rule: null, reason: 'no_rule', variants: [] };
  if (q.irrigation === 'unknown' && cand.some((r) => r.irrigation !== 'any')) return { rule: null, reason: 'need_irrigation', variants: [] };
  const byWater = cand.filter((x) => x.irrigation === 'any' || x.irrigation === q.irrigation);
  if (!byWater.length) return { rule: null, reason: 'no_rule', variants: [] };
  const variants = byWater.map((r) => r.variant).filter(Boolean);
  if (variants.length) {
    const r = byWater.find((x) => x.variant?.id === q.variant) ?? null;
    return r ? { rule: r, reason: 'match', variants } : { rule: null, reason: 'need_variant', variants };
  }
  return { rule: byWater[0], reason: 'match', variants: [] };
}

/** Plan from a matched rule for a field, minus N already applied (rule totals are season totals). */
export function planFromRule(rule: CropRule, area: number, unit: AreaUnit, alreadyAppliedN: number): PlanResult {
  const fieldHa = areaHa(area, unit);
  const total = rule.kgNPerHa * fieldHa;
  const remaining = Math.max(0, total - alreadyAppliedN);
  const pct = rule.product?.nPct ?? null;
  const applications: PlanLine[] = (rule.splits ?? []).map((s, k) => ({
    label: s.timing?.en ?? `Application ${k + 1}`, kgN: total * s.fraction, kgProduct: pct ? productForN(total * s.fraction, pct) : null,
  }));
  const missing: MissingInput[] = [];
  if (!rule.splits) missing.push('splits');
  if (!pct) missing.push('grade');
  return {
    ok: true, missing, warnings: [], fieldHa, kgNField: remaining, kgProductField: pct ? productForN(remaining, pct) : null,
    perHa: { kgN: rule.kgNPerHa, kgProduct: pct ? productForN(rule.kgNPerHa, pct) : null },
    perAcre: { kgN: rule.kgNPerHa * HA_PER_ACRE, kgProduct: pct ? productForN(rule.kgNPerHa * HA_PER_ACRE, pct) : null },
    applications, interpretation: `${rule.kgNPerHa} kg N per ha (season total) from ${rule.sources[0].title}.`,
  };
}

/* ---------------- district-wise GFR (rate) + verified state schedule (timing) ---------------- */

export type GuideCrop = 'Rice' | 'Wheat' | 'Maize' | 'Sugarcane';
export type Season = 'kharif' | 'rabi';
const GFR_KEYS: Record<GuideCrop, GfrCrop[]> = { Rice: ['rice_kharif', 'rice_rabi'], Wheat: ['wheat'], Maize: ['maize_kharif', 'maize_rabi'], Sugarcane: ['sugarcane'] };
const seasonOf = (k: GfrCrop): Season | null => (k.endsWith('_kharif') ? 'kharif' : k.endsWith('_rabi') ? 'rabi' : null);

export const GFR_SOURCE: RuleSource = { title: GFR.source.title, url: GFR.source.url, section: `Annexure 1 (district table). ${GFR.source.basis} Listed on: ${GFR.source.listedOn}.`, published: GFR.source.published, reviewed: GFR.source.reviewed };

export function gfrStates(): string[] { return Object.keys(GFR.states).sort(); }
export function gfrDistricts(state: string): string[] { return Object.keys(GFR.states[state] ?? {}).sort(); }
/** Crops (and seasons) with a district value. */
export function gfrCrops(state: string, district: string): { crop: GuideCrop; seasons: Season[] }[] {
  const row = GFR.states[state]?.[district] ?? {};
  return (Object.keys(GFR_KEYS) as GuideCrop[]).map((crop) => ({ crop, seasons: GFR_KEYS[crop].filter((k) => row[k] !== undefined).map(seasonOf).filter(Boolean) as Season[], has: GFR_KEYS[crop].some((k) => row[k] !== undefined) }))
    .filter((x) => x.has).map(({ crop, seasons }) => ({ crop, seasons }));
}

export interface GuideQuery {
  state: string;
  district: string;
  crop: GuideCrop | '';
  season: Season | '' ;
  irrigation: 'irrigated' | 'rainfed' | 'unknown';
  /** Farmyard manure at the bulletin's rate already applied (only asked when the source gives a credit). */
  fym: 'yes' | 'no' | 'unknown' | '';
}

export interface GuidePlan {
  reason: 'match' | 'no_rule' | 'need_season' | 'need_fym';
  kgNPerHa: number;
  /** Rate after the farmyard manure credit (kg N/ha). */
  kgNPerHaNet: number;
  rule: CropRule | null;
  rateSource: RuleSource | null;
  timingSource: RuleSource | null;
  fymCredit: { fymTonnesPerHa: number; kgN: number } | null;
  /** Older state-level rule for comparison (e.g. TNAU), when the district table supersedes it. */
  stateRule: CropRule | null;
}

/**
 * District rate from the GFR table. Timing, product and placement come only from a verified
 * state schedule for the same state and crop (TNAU for Tamil Nadu); otherwise they stay empty.
 * TNAU's rice page itself says to use STCR-based recommendations first, and the GFR table is STCR-based.
 */
export function planGuide(q: GuideQuery): GuidePlan {
  const none: GuidePlan = { reason: 'no_rule', kgNPerHa: NaN, kgNPerHaNet: NaN, rule: null, rateSource: null, timingSource: null, fymCredit: null, stateRule: null };
  if (!q.crop) return none;
  const row = GFR.states[q.state]?.[q.district];
  const keys = GFR_KEYS[q.crop].filter((k) => row && row[k] !== undefined);
  const stateRules = CROP_RULES.filter((r) => r.state === q.state && r.crop === q.crop && r.sources.every((s) => s.reviewed));
  if (!keys.length) {
    // No district value: fall back to a verified state rule (needs variety/irrigation answers handled by matchRule).
    const m = matchRule({ state: q.state, district: q.district, crop: q.crop, irrigation: q.irrigation });
    return m.rule ? { ...none, reason: 'match', kgNPerHa: m.rule.kgNPerHa, kgNPerHaNet: m.rule.kgNPerHa, rule: m.rule, rateSource: m.rule.sources[0], timingSource: m.rule.sources[0] } : none;
  }
  let key = keys[0];
  if (keys.length > 1) {
    const k = keys.find((x) => seasonOf(x) === q.season);
    if (!k) return { ...none, reason: 'need_season' };
    key = k;
  }
  const rate = row![key]!;
  const fymNote = GFR.fym[q.state]?.[q.crop.toLowerCase()] ?? null;
  if (fymNote && !q.fym) return { ...none, reason: 'need_fym', kgNPerHa: rate, fymCredit: fymNote };
  const credit = fymNote && q.fym === 'yes' ? fymNote.kgN : 0;
  // Timing from a verified state schedule for this crop; maize schedule is for irrigated maize only.
  const timingRule = stateRules.find((r) => r.irrigation === 'any' || r.irrigation === q.irrigation) ?? null;
  const rule: CropRule = {
    id: `gfr-${q.state}-${q.district}-${key}`, state: q.state, districts: [q.district], crop: q.crop, season: seasonOf(key), irrigation: 'any', kgNPerHa: rate - credit,
    product: timingRule?.product ?? null, splits: timingRule?.splits ?? null, generalSchedule: true,
    applicability: `District-wise general recommendation for ${q.district}, ${q.state}${seasonOf(key) ? ` (${seasonOf(key)})` : ''}: ${rate} kg N/ha${credit ? `, minus ${credit} kg N/ha for ${fymNote!.fymTonnesPerHa} t/ha farmyard manure` : ''}.${timingRule ? ` ${timingRule.product ? 'Timing and product follow' : 'Timing follows'} ${timingRule.sources[0].title}.` : ' The district table gives the rate only; timing, product and placement are not given.'}`,
    sources: timingRule ? [GFR_SOURCE, timingRule.sources[0]] : [GFR_SOURCE],
  };
  return { reason: 'match', kgNPerHa: rate, kgNPerHaNet: rate - credit, rule, rateSource: GFR_SOURCE, timingSource: timingRule?.sources[0] ?? null, fymCredit: fymNote, stateRule: stateRules[0] ?? null };
}
