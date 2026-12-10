/** Nitrogen fertiliser planner UI. Deterministic maths only; no AI, no strip input. */
import { HA_PER_ACRE, gfrCrops, gfrDistricts, gfrStates, planGuide, type GuideCrop, type Season, CROP_RULES, matchRule, planFromCard, planFromRule, type AreaUnit, type CropRule, type DoseMeaning, type MissingInput, type PlanResult, type RateBasis, type RatePer, type ShcInput } from '../core/fertiliser.js';
import { h } from '../ui/dom.js';
import { getLang, num, t, type Key } from './i18n.js';

type Path = null | 'card' | 'guide';
interface PlanState {
  path: Path;
  demo: boolean;
  card: ShcInput & { product: 'urea' | 'other' | null; dontKnow: Record<string, boolean> };
  guide: { state: string; district: string; crop: GuideCrop | ''; season: Season | ''; fym: 'yes' | 'no' | 'unknown' | ''; stage: string; irrigation: 'irrigated' | 'rainfed' | 'unknown'; variant: string; area: number | null; areaUnit: AreaUnit; applied: number | null };
  shown: boolean;
}

function emptyCard(): PlanState['card'] {
  return { crop: '', rate: null, rateBasis: null, ratePer: null, productNPct: null, productName: '', area: null, areaUnit: null, doseMeaning: null, alreadyAppliedN: null, officialSplits: null, product: null, dontKnow: {} };
}
export const plan: PlanState = { path: null, demo: false, card: emptyCard(), guide: { state: '', district: '', crop: '', season: '', fym: '', stage: '', irrigation: 'unknown', variant: '', area: null, areaUnit: 'acre', applied: null }, shown: false };

/** Illustrative inputs for the labelled demo plan (the maths example: 23 kg N next dose, urea 46% N). */
export function loadDemoPlan(): void {
  plan.path = 'card'; plan.demo = true; plan.shown = true;
  plan.card = { ...emptyCard(), crop: 'Maize (example)', rate: 23, rateBasis: 'N', ratePer: 'field', product: 'urea', productNPct: 46, productName: 'Urea', area: 1, areaUnit: 'acre', doseMeaning: 'next', alreadyAppliedN: null, officialSplits: null };
}

export function planView(rerender: () => void): HTMLElement {
  const head = h('div', { class: 'f-page-head' }, h('h1', { 'data-read': '1' }, t('planTitle')), h('p', { class: 'f-note' }, t('aiOff')));
  if (!plan.path) {
    return h('div', { class: 'f-stack' }, head, h('p', { 'data-read': '1' }, t('planLead')),
      h('button', { type: 'button', class: 'f-choice', id: 'plan-card', onclick: () => { plan.path = 'card'; plan.demo = false; plan.shown = false; rerender(); } }, h('strong', { 'data-read': '1' }, t('pathCard')), h('span', null, t('pathCardSub'))),
      h('button', { type: 'button', class: 'f-choice', id: 'plan-guide', onclick: () => { plan.path = 'guide'; plan.shown = false; rerender(); } }, h('strong', { 'data-read': '1' }, t('pathGuide')), h('span', null, t('pathGuideSub'))),
      h('button', { type: 'button', class: 'f-btn f-btn-ghost', id: 'plan-demo', onclick: () => { loadDemoPlan(); rerender(); } }, t('demoPlan')));
  }
  const back = h('button', { type: 'button', class: 'f-link', id: 'plan-back', onclick: () => { plan.path = null; plan.shown = false; if (plan.demo) { plan.demo = false; plan.card = emptyCard(); } rerender(); } }, `← ${t('planLead')}`);
  return h('div', { class: 'f-stack' }, head, back, plan.path === 'card' ? cardForm(rerender) : guideForm(rerender));
}

function seg<T extends string>(id: string, value: T | null, opts: [T, string][], onPick: (v: T) => void, dontKnow?: () => void): HTMLElement {
  return h('div', { class: 'f-seg', role: 'group', id },
    ...opts.map(([v, label]) => h('button', { type: 'button', class: `f-seg-b${value === v ? ' on' : ''}`, 'data-v': v, 'aria-pressed': String(value === v), onclick: () => onPick(v) }, label)),
    dontKnow ? h('button', { type: 'button', class: 'f-seg-b f-dk', 'data-v': 'dk', onclick: dontKnow }, t('dontKnow')) : null);
}

function numIn(id: string, value: number | null, onChange: (v: number | null) => void): HTMLInputElement {
  const inp = h('input', { type: 'number', inputmode: 'decimal', min: 0, step: 'any', id, value: value ?? '' });
  inp.addEventListener('input', () => { const v = inp.value === '' ? null : Number(inp.value); onChange(v !== null && Number.isFinite(v) ? v : null); });
  return inp;
}

function q(label: string, control: HTMLElement, dk?: boolean): HTMLElement {
  return h('div', { class: 'f-q' }, h('div', { class: 'f-q-l' }, label), control, dk ? h('p', { class: 'f-note f-dk-help' }, t('dontKnowHelp')) : null);
}

function cardForm(rerender: () => void): HTMLElement {
  const c = plan.card;
  const re = () => { plan.shown = false; rerender(); };
  const dk = (k: string) => () => { c.dontKnow[k] = true; rerender(); };
  const pick = <K extends keyof ShcInput>(k: K) => (v: ShcInput[K]) => { (c as ShcInput)[k] = v; c.dontKnow[k as string] = false; re(); };
  const crop = h('input', { type: 'text', id: 'card-crop', value: c.crop });
  crop.addEventListener('input', () => { c.crop = crop.value; });
  const form = h('section', { class: 'f-card' },
    plan.demo ? h('div', { class: 'f-flag f-demo', id: 'demo-plan-label' }, t('demoPlanLabel')) : null,
    q(t('cardCrop'), crop),
    q(t('cardRate'), numIn('card-rate', c.rate, (v) => { c.rate = v; plan.shown = false; }), c.dontKnow.rate),
    q(t('cardRateBasis'), seg<RateBasis>('card-basis', c.rateBasis, [['N', t('basisN')], ['product', t('basisProduct')]], pick('rateBasis'), dk('rateBasis')), c.dontKnow.rateBasis),
    q(t('cardRatePer'), seg<RatePer>('card-per', c.ratePer, [['ha', t('perHa')], ['acre', t('perAcre')], ['field', t('perField')]], pick('ratePer'), dk('ratePer')), c.dontKnow.ratePer),
    q(t('cardDoseMeaning'), seg<DoseMeaning>('card-dose', c.doseMeaning, [['total', t('doseTotal')], ['next', t('doseNext')]], pick('doseMeaning'), dk('doseMeaning')), c.dontKnow.doseMeaning),
    c.doseMeaning === 'total' ? q(t('alreadyApplied'), numIn('card-applied', c.alreadyAppliedN, (v) => { c.alreadyAppliedN = v; plan.shown = false; })) : null,
    q(t('productGrade'), h('div', null,
      seg<'urea' | 'other'>('card-product', c.product, [['urea', t('productUrea')], ['other', t('productOther')]], (v) => { c.product = v; c.productName = v === 'urea' ? 'Urea' : ''; c.productNPct = v === 'urea' ? 46 : null; re(); }, dk('product')),
      c.product === 'other' ? h('label', { class: 'f-field' }, h('span', null, t('productPct')), numIn('card-pct', c.productNPct, (v) => { c.productNPct = v; plan.shown = false; })) : null), c.dontKnow.product),
    q(t('area'), h('div', { class: 'f-row' }, numIn('card-area', c.area, (v) => { c.area = v; plan.shown = false; }),
      seg<AreaUnit>('card-unit', c.areaUnit, [['acre', t('acres')], ['ha', t('hectares')]], pick('areaUnit')))),
    q(t('officialSplits'), numIn('card-splits', c.officialSplits, (v) => { c.officialSplits = v; plan.shown = false; })),
    h('button', { type: 'button', class: 'f-btn f-btn-primary f-btn-big', id: 'card-calc', onclick: () => { plan.shown = true; rerender(); } }, t('calculate')));
  return h('div', { class: 'f-stack' }, form, plan.shown ? planOutput(planFromCard(c), null, plan.demo) : null);
}

function missingList(m: MissingInput[]): HTMLElement | null {
  if (!m.length) return null;
  return h('div', { class: 'f-alert', id: 'plan-missing', 'data-read': '1' }, h('strong', null, t('missingTitle')), h('ul', null, m.map((k) => h('li', null, t(`miss_${k}` as Key)))));
}

function planOutput(r: PlanResult, rule: CropRule | null, demo: boolean): HTMLElement {
  if (!r.ok) return h('section', { class: 'f-card', id: 'plan-result' }, missingList(r.missing));
  const L = getLang();
  const product = rule?.product ?? (plan.card.productNPct ? { name: plan.card.productName || '—', nPct: plan.card.productNPct } : null);
  const fieldHa = num(r.fieldHa, 2);
  const card = (title: string, ...body: (HTMLElement | string | null)[]) => h('div', { class: 'f-action', 'data-read': '1', 'data-say': `${title}: ${body.filter(Boolean).slice(0, 2).map((b) => (typeof b === 'string' ? b : b!.textContent)).join('. ')}` }, h('h3', null, title), ...body);
  const howMuch = r.kgProductField !== null
    ? [h('div', { class: 'f-big', id: 'plan-product-kg' }, `${num(r.kgProductField, 1)} kg`, h('span', { class: 'f-unit' }, ` ${product?.name ?? ''}`)),
      h('p', { id: 'plan-n-kg' }, `= ${num(r.kgNField, 1)} kg N · `, t('forWholeField', { a: fieldHa })),
      h('p', { class: 'f-small' }, t('perHaLine', { p: num(r.perHa.kgProduct ?? NaN, 1), n: num(r.perHa.kgN, 1) })),
      h('p', { class: 'f-small' }, t('perAcreLine', { p: num(r.perAcre.kgProduct ?? NaN, 1), n: num(r.perAcre.kgN, 1) }))]
    : [h('p', { id: 'plan-n-only' }, rule ? t('nOnlyRule', { n: num(r.kgNField, 1) }) : t('nOnly', { n: num(r.kgNField, 1) }))];
  const splits = rule?.splits;
  const when = splits ? h('ul', { id: 'plan-when' }, splits.map((s, k) => h('li', null, `${s.timing ? s.timing[L] : t(rule ? 'notInSource' : 'notInCard')}: ${num(r.applications[k]?.kgN ?? NaN, 1)} kg N${r.applications[k]?.kgProduct != null ? ` · ${num(r.applications[k].kgProduct!, 1)} kg ${product?.name ?? ''}` : ''}`)))
    : r.applications.length ? h('ul', null, r.applications.map((a) => h('li', null, `${a.label}: ${num(a.kgN, 1)} kg N${a.kgProduct !== null ? ` · ${num(a.kgProduct, 1)} kg ${product?.name ?? ''}` : ''}`)))
    : h('p', { id: 'plan-when-missing' }, t(rule ? 'notInSource' : 'notInCard'));
  const where = splits && splits.some((s) => s.placement) ? h('ul', null, splits.map((s) => h('li', null, s.placement ? s.placement[L] : t(rule ? 'notInSource' : 'notInCard')))) : h('p', null, t(rule ? 'notInSource' : 'notInCard'));
  return h('section', { class: 'f-card', id: 'plan-result' },
    demo ? h('div', { class: 'f-flag f-demo' }, t('demoPlanLabel')) : null,
    rule?.generalSchedule ? h('p', { class: 'f-flag' }, t('generalSchedule')) : null,
    r.warnings.map((w) => h('div', { class: 'f-alert plan-warn', role: 'alert', 'data-read': '1' }, t(`warn_${w}` as Key))),
    h('div', { class: 'f-actions' },
      card(t('cardWhatToBuy'), h('p', { id: 'plan-buy' }, product ? `${product.name} (${product.nPct}% N)` : rule ? t('noProductInSource') : '—'), product && /urea/i.test(product.name) ? h('p', { class: 'f-small' }, t('ureaNote')) : null, h('p', { class: 'f-small' }, t('buyNote'))),
      card(t('cardHowMuch'), ...howMuch),
      card(t('cardWhen'), when),
      card(t('cardHowMany'), h('p', null, r.applications.length ? t(rule ? 'howManySource' : 'howMany', { k: r.applications.length }) : splits ? String(splits.length) : t(rule ? 'notInSource' : 'notInCard'))),
      card(t('cardWhere'), where)),
    missingList(r.missing.filter((m) => (rule ? m !== 'grade' && !(m === 'splits' && rule.splits) : m !== 'grade' || r.kgProductField === null))),
    calcExplain(r, rule, product),
    rule ? h('div', { class: 'f-small' }, h('strong', null, t('sourceTitle')), rule.sources.map((s) => h('p', null, h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title), ` · ${s.section} · `, t('sourceReviewed', { d: s.reviewed ?? '' })))) : null);
}

/** Step-by-step arithmetic for the plan shown (both routes). */
function calcExplain(r: PlanResult, rule: CropRule | null, product: { name: string; nPct: number } | null): HTMLElement {
  const n1 = (v: number) => num(v, 1), n3 = (v: number) => num(v, 3);
  const lines: string[] = [t('calcArea', { ha: n3(r.fieldHa), ac: num(r.fieldHa / HA_PER_ACRE, 2) })];
  if (rule) {
    const total = rule.kgNPerHa * r.fieldHa;
    const applied = plan.guide.applied ?? 0;
    lines.push(t('calcRule', { rate: n1(rule.kgNPerHa) }), t('calcTotal', { rate: n1(rule.kgNPerHa), ha: n3(r.fieldHa), total: n1(total) }));
    if (applied) lines.push(t('calcApplied', { applied: n1(applied), left: n1(r.kgNField) }));
    if (rule.splits) lines.push(t('calcDoses', { k: rule.splits.length }));
  } else {
    lines.push(t('calcCard', { text: r.interpretation }));
    if (r.applications.length) lines.push(t('calcDoses', { k: r.applications.length }));
  }
  if (product && r.kgProductField !== null) lines.push(t('calcProduct', { n: n1(r.kgNField), pct: product.nPct, name: product.name, kg: n1(r.kgProductField) }));
  return h('details', { class: 'f-details', id: 'plan-calc', open: true }, h('summary', null, t('calcTitle')),
    h('ol', { class: 'f-list' }, lines.map((x) => h('li', null, x))));
}

function guideForm(rerender: () => void): HTMLElement {
  const g = plan.guide;
  const sel = (id: string, value: string, opts: [string, string][], placeholder: string, onPick: (v: string) => void) => {
    const el = h('select', { id, class: 'f-select' }, h('option', { value: '' }, placeholder), ...opts.map(([v, l]) => h('option', { value: v }, l)));
    el.value = value;
    el.addEventListener('change', () => { onPick(el.value); plan.shown = false; setTimeout(rerender, 0); });
    return el;
  };
  const crops = g.state && g.district ? gfrCrops(g.state, g.district) : [];
  const cropInfo = crops.find((c) => c.crop === g.crop);
  const cropName: Record<GuideCrop, Key> = { Rice: 'cropRice', Wheat: 'cropWheat', Maize: 'cropMaize', Sugarcane: 'cropSugarcane' };
  const probe = g.crop ? planGuide({ state: g.state, district: g.district, crop: g.crop, season: g.season, irrigation: g.irrigation, fym: g.fym || 'no' }) : null;
  const fymNote = g.crop ? planGuide({ state: g.state, district: g.district, crop: g.crop, season: g.season || (cropInfo?.seasons[0] ?? ''), irrigation: g.irrigation, fym: '' }).fymCredit : null;
  const needsWater = !!probe && CROP_RULES.some((r) => r.state === g.state && r.crop === g.crop && r.irrigation !== 'any');
  const form = h('section', { class: 'f-card' },
    q(t('guideState'), sel('guide-state', g.state, gfrStates().map((x) => [x, x]), t('choose'), (v) => { g.state = v; g.district = ''; g.crop = ''; g.season = ''; g.fym = ''; })),
    g.state ? q(t('guideDistrict'), sel('guide-district', g.district, gfrDistricts(g.state).map((x) => [x, x]), t('choose'), (v) => { g.district = v; g.crop = ''; g.season = ''; g.fym = ''; })) : null,
    g.district ? q(t('guideCrop'), sel('guide-crop', g.crop, crops.map((c) => [c.crop, t(cropName[c.crop])]), t('choose'), (v) => { g.crop = v as GuideCrop; g.season = ''; g.fym = ''; })) : null,
    cropInfo && cropInfo.seasons.length > 1 ? q(t('guideSeason'), seg<Season>('guide-season', g.season || null, [['kharif', t('kharif')], ['rabi', t('rabi')]], (v) => { g.season = v; plan.shown = false; rerender(); })) : null,
    fymNote ? q(t('fymQ', { t: fymNote.fymTonnesPerHa }), seg<'yes' | 'no'>('guide-fym', g.fym === 'unknown' ? null : (g.fym || null) as 'yes' | 'no' | null, [['yes', t('yes')], ['no', t('no')]], (v) => { g.fym = v; plan.shown = false; rerender(); }, () => { g.fym = 'unknown'; rerender(); }), g.fym === 'unknown') : null,
    needsWater ? q(t('guideIrrigation'), seg('guide-irr', g.irrigation === 'unknown' ? null : g.irrigation, [['irrigated', t('irrigated')], ['rainfed', t('rainfed')]], (v) => { g.irrigation = v; plan.shown = false; rerender(); }, () => { g.irrigation = 'unknown'; rerender(); })) : null,
    q(t('area'), h('div', { class: 'f-row' }, numIn('guide-area', g.area, (v) => { g.area = v; plan.shown = false; }), seg<AreaUnit>('guide-unit', g.areaUnit, [['acre', t('acres')], ['ha', t('hectares')]], (v) => { g.areaUnit = v; rerender(); }))),
    q(t('alreadyApplied'), numIn('guide-applied', g.applied, (v) => { g.applied = v; plan.shown = false; })),
    h('p', { class: 'f-note' }, t('guideMissingHelp')),
    h('button', { type: 'button', class: 'f-btn f-btn-primary f-btn-big', id: 'guide-find', onclick: () => { plan.shown = true; rerender(); } }, t('findGuide')));
  let out: HTMLElement | null = null;
  if (plan.shown) {
    const p = planGuide({ state: g.state, district: g.district, crop: g.crop, season: g.season, irrigation: g.irrigation, fym: g.fym === 'unknown' ? 'no' : g.fym });
    if (p.rule && g.area) out = h('div', { class: 'f-stack' },
      h('p', { class: 'f-note', id: 'plan-applicability' }, p.rule.applicability),
      g.fym === 'unknown' && p.fymCredit ? h('p', { class: 'f-flag' }, t('fymUnknown')) : null,
      planOutput(planFromRule(p.rule, g.area, g.areaUnit, g.applied ?? 0), p.rule, false));
    else if (p.rule) out = h('section', { class: 'f-card', id: 'plan-result' }, missingList(['area']));
    else if (p.reason === 'need_season') out = h('section', { class: 'f-card', id: 'plan-result' }, h('div', { class: 'f-alert', id: 'plan-need-season' }, t('needSeason')));
    else if (p.reason === 'need_fym') out = h('section', { class: 'f-card', id: 'plan-result' }, h('div', { class: 'f-alert', id: 'plan-need-fym' }, t('needFym')));
    else out = h('section', { class: 'f-card', id: 'plan-result' }, h('div', { class: 'f-alert', id: 'plan-no-rule', 'data-read': '1' }, h('strong', null, t('noRule')), h('p', null, t('noRuleNext'))),
      h('button', { type: 'button', class: 'f-btn f-btn-primary', id: 'plan-to-card', onclick: () => { plan.path = 'card'; plan.shown = false; rerender(); } }, t('pathCard')));
  }
  void matchRule;
  return h('div', { class: 'f-stack' }, form, out);
}
