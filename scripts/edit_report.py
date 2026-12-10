"""Edit the Soil Probe research report PDF in place (content-stream level, original embedded fonts).

1. Every page: right-hand running header -> HEADER_RIGHT (right edge kept where it was).
2. Page 1: remove old title + abstract + keywords; typeset a small bold label, the new title,
   the original author line, the new abstract and new keywords, with the report's own fonts.
"""
import re, sys
import pypdf
from pypdf.generic import ContentStream, NameObject, StreamObject

SRC, OUT, HEADER_RIGHT = sys.argv[1], sys.argv[2], sys.argv[3]

LABEL = "Title of Research Report"
TITLE = "Soil Probe: A Smartphone Fluorescence Test for Soil Nutrients Using Carbon Quantum Dots Made from Brewer’s Spent Grain"
ABSTRACT = [
    "Fluorescent carbon quantum dots (CQDs) were synthesised from brewer’s spent grain (BSG), a brewery by-product, by hydrothermal carbonisation without added dopants. Under 365 nm excitation, the CQDs showed blue fluorescence near 452 nm.",
    "UV–visible and fluorescence spectroscopy suggest that phosphate ions interact with oxygen-containing surface groups on the CQDs, passivating non-radiative surface defect sites and producing a concentration-dependent increase in fluorescence (turn-on). Ammonium ions, by contrast, quenched fluorescence without significant peak shifting. Potassium showed weak direct sensitivity; an indirect valinomycin-assisted strategy produced preliminary fluorescence changes and is still being optimised.",
    "In aqueous standards, phosphate and ammonium responses were linear over 10–500 µM and 10–300 µM, respectively (R² = 0.982 and 0.975), with detection limits of 21 and 30 µM. A 3D-printed dark chamber housing a 365 nm UV LED and a smartphone camera enabled blue-channel fluorescence measurement through a custom application. For 30 blind laboratory-prepared standards, the mean absolute percentage error of smartphone results relative to benchtop spectrofluorometry was 6.3% for phosphate and 7.1% for ammonium.",
    "Fifteen agricultural soils from Andhra Pradesh were extracted separately for phosphate and ammonium. Soil-phosphate extracts fell below the quantification limit, so phosphate results were interpreted only as semi-quantitative screening. Smartphone-based low, medium, or high classifications agreed with a commercial soil-testing kit for 13 of 15 samples for phosphorus and 14 of 15 for ammonium-nitrogen.",
    "By linking brewery-waste valorisation with smartphone fluorescence analysis, Soil Probe offers a low-cost soil-nutrient screening approach for sustainable agriculture.",
]
KEYWORDS = "brewer’s spent grain, carbon quantum dots, hydrothermal carbonisation, fluorescence sensing, smartphone fluorometry, ammonium, phosphate, soil nutrient screening, waste valorisation, sustainable agriculture"

X0, W = 70.866, 595.276 - 2 * 70.866       # left margin, text width (A4, 2.5 cm margins)
BODY, LEAD, PARGAP = 10.9091, 13.549, 19.516
HEAD = 14.3462

r = pypdf.PdfReader(SRC)
w = pypdf.PdfWriter(clone_from=r)
fonts = w.pages[0]['/Resources']['/Font']

GLYPH = {',': 'comma', '.': 'period', '-': 'hyphen', ':': 'colon', ';': 'semicolon', '(': 'parenleft', ')': 'parenright',
         '%': 'percent', '’': 'quoteright', "'": 'quoteright', '–': 'endash', '—': 'emdash', '=': 'equal', '/': 'slash',
         '+': 'plus', '?': 'question', '&': 'ampersand', '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four',
         '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine', 'µ': 'mu'}

class Font:
    def __init__(self, res):
        self.res = res
        f = fonts[res].get_object()
        self.first = int(f['/FirstChar']); self.widths = [float(x) for x in f['/Widths']]
        self.codes = {}
        code = None
        for item in f['/Encoding'].get_object()['/Differences']:
            if isinstance(item, (int,)) or hasattr(item, 'as_numeric'):
                code = int(item)
            else:
                self.codes[str(item)[1:]] = code; code += 1
        charset = str(f['/FontDescriptor'].get_object().get('/CharSet', ''))
        self.have = set(x for x in charset.split('/') if x)
    def code(self, glyph):
        if glyph not in self.have or glyph not in self.codes:
            raise KeyError(f'{self.res} lacks glyph {glyph}')
        return self.codes[glyph]
    def width(self, code):
        return self.widths[code - self.first] / 1000.0

F_REG, F_HEAD, F_BOLD, F_SUP, F_MATH = Font('/F43'), Font('/F49'), Font('/F58'), Font('/F70'), Font('/F76')
LIGS = [('ffi', 'ffi'), ('ff', 'ff'), ('fi', 'fi'), ('fl', 'fl')]

def glyphs(text, font, ligatures):
    out, i = [], 0
    while i < len(text):
        if ligatures:
            m = next(((s, g) for s, g in LIGS if text.startswith(s, i) and g in font.have), None)
            if m: out.append(m[1]); i += len(m[0]); continue
        ch = text[i]; out.append(GLYPH.get(ch, ch)); i += 1
    return out

def esc(code):
    c = chr(code)
    return '\\%03o' % code if code < 32 or code > 126 or c in '()\\' else c

# A "run" is (font, size, rise, [codes]); a word is a list of runs.
def runs_for_word(word, font, size, ligs):
    if font is F_HEAD:                       # title font has no N: borrow it from LM Roman 10 Bold
        rs, cur = [], None
        for g in glyphs(word, font, False):
            f = F_BOLD if g == 'N' else F_HEAD
            if cur and cur[0] is f: cur[3].append(f.code(g))
            else: cur = [f, size, 0.0, [f.code(g)]]; rs.append(cur)
        return [tuple(x) for x in rs]
    rs = []
    # special tokens inside body text
    parts = re.split(r'(µ|R²|²)', word)
    for p in parts:
        if not p: continue
        if p == 'µ':
            rs.append((F_MATH, BODY, 0.0, [F_MATH.code('mu')]))
        elif p == 'R²':
            rs.append((F_MATH, BODY, 0.0, [F_MATH.code('R')])); rs.append((F_SUP, 7.9701, 3.958, [F_SUP.code('two')]))
        elif p == '²':
            rs.append((F_SUP, 7.9701, 3.958, [F_SUP.code('two')]))
        else:
            rs.append((font, size, 0.0, [font.code(g) for g in glyphs(p, font, ligs)]))
    return rs

def word_width(rs):
    return sum(f.width(c) * size for f, size, _, cs in rs for c in cs)

def tokens(text, font, size, ligs=True):
    # thin non-breaking space before µ in "500 µM"
    text = re.sub(r'(\d) µ', '\\1\u2009µ', text)
    words = []
    for wd in text.split(' '):
        pieces = re.split(r'(?<=[A-Za-z]{4}-)(?=[A-Za-z]{4})', wd) if ligs else [wd]
        for pi, piece in enumerate(pieces):
            sub = piece.split('\u2009')
            rs = []
            for k, s in enumerate(sub):
                if k: rs.append(('THIN', size * 0.1667))
                rs.extend(runs_for_word(s, font, size, ligs))
            if pi: rs.insert(0, ('JOIN',))
            words.append(rs)
    return words

def rwidth(rs):
    return sum(0 if x[0] == 'JOIN' else x[1] if x[0] == 'THIN' else word_width([x]) for x in rs)

def joined(wd):
    return bool(wd) and wd[0][0] == 'JOIN'

def emit_line(words, x, y, size, space_nat, justify, width=W):
    nat = sum(rwidth(wd) for wd in words)
    gaps = sum(1 for i, wd in enumerate(words) if i and not joined(wd))
    s, space = 1.0, space_nat
    if justify and gaps:
        full = nat + gaps * space_nat
        if 0.98 * full <= width <= 1.02 * full: s = width / full
        else:
            s = 1.02 if full < width else 0.98
            space = (width / s - nat) / gaps
    ops = [f'{s:.4f} 0 0 1 {x:.3f} {y:.3f} Tm']
    cur_font, cur_rise, arr = None, 0.0, []
    def flush():
        if arr: ops.append('[' + ''.join(arr) + ']TJ'); arr.clear()
    pending = 0.0
    for i, wd in enumerate(words):
        if i and not joined(wd): pending += space
        for item in wd:
            if item[0] == 'JOIN': continue
            if item[0] == 'THIN': pending += item[1]; continue
            f, sz, rise, cs = item
            if (f, sz) != cur_font or rise != cur_rise:
                if pending and arr:            # keep the word space in the previous run so text extraction sees it
                    arr.append(f'{-pending / cur_font[1] * 1000:.1f}'); pending = 0.0
                flush()
                if (f, sz) != cur_font: ops.append(f'{f.res} {sz} Tf'); cur_font = (f, sz)
                if rise != cur_rise: ops.append(f'{rise} Ts'); cur_rise = rise
            if pending:
                arr.append(f'{-pending / sz * 1000:.1f}'); pending = 0.0
            arr.append('(' + ''.join(esc(c) for c in cs) + ')')
    flush()
    if cur_rise: ops.append('0 Ts')
    return ops

def paragraph(words, y, size, space_nat, justify=True, first_extra=None):
    """Greedy fill of words into lines of width W. Returns (ops, y_after_last_line)."""
    lines, cur, cur_w = [], [], 0.0
    limit = lambda first: W - (first_extra[1] if first and first_extra else 0)
    for wd in words:
        ww = rwidth(wd)
        add = ww + (space_nat if cur and not joined(wd) else 0)
        if cur and (cur_w + add) * 0.98 > limit(not lines):
            lines.append(cur); cur, cur_w = [wd], ww
        else:
            cur.append(wd); cur_w += add
    if cur: lines.append(cur)
    ops = []
    for i, ln in enumerate(lines):
        last = i == len(lines) - 1
        x = X0 + (first_extra[1] if i == 0 and first_extra else 0)
        ops += emit_line(ln, x, y, size, space_nat, justify and not last, limit(i == 0))
        if not last: y -= LEAD
    return ops, y, len(lines)

# ---------- running header on every page ----------
hdr_re = re.compile(r'(\[\(Researc\)28\(h\)-333\(Rep\)-28\(ort\))(-?\d+)(\(2026\).*?\(\\050Asia\\051\))\]TJ', re.S)

def header_width_thousandths(tj):
    total = 0.0
    for tok in re.findall(r'\((?:\\.|[^\\)])*\)|-?\d+(?:\.\d+)?', tj):
        if tok.startswith('('):
            s = bytes(tok[1:-1], 'latin-1').decode('unicode_escape').encode('latin-1')
            total += sum(F_REG.widths[b - F_REG.first] for b in s)
        else:
            total -= float(tok)
    return total

new_right = '(' + ''.join(esc(F_REG.code(GLYPH.get(c, c))) if c != ' ' else ')-333(' for c in HEADER_RIGHT) + ')'
for pg in w.pages:
    data = pg.get_contents().get_data().decode('latin-1')
    m = hdr_re.search(data)
    assert m, 'header not found'
    old_w = header_width_thousandths(m.group(3))
    new_w = header_width_thousandths(new_right)
    kern = int(m.group(2)) + (new_w - old_w)
    data = data[:m.start()] + m.group(1) + f'{kern:.0f}' + new_right + ']TJ' + data[m.end():]
    pg.replace_contents(_stream := StreamObject())
    _stream.set_data(data.encode('latin-1'))
    pg.replace_contents(_stream)

# ---------- page 1 body ----------
p1 = w.pages[0]
data = p1.get_contents().get_data().decode('latin-1')
t_start = data.index('/F49 14.3462 Tf 1.02 0 0 1 70.866 749.568 Tm')
a_m = re.search(r'/F43 10\.9091 Tf 109\.372 -30\.318 Td (\[\(Ja\)28.*?\]TJ)', data)
author_tj = a_m.group(1)
kw2 = re.search(r'1 0 0 1 70\.866 343\.362 Tm \[\(detection,\).*?\]TJ', data)
ack = re.search(r'/F49 14\.3462 Tf (-?[\d.]+) (-?[\d.]+) Td (\[\(A\)31\(c\)31\(kno\).*?\]TJ)', data[kw2.end():])
ack_x, ack_y = 70.866 + float(ack.group(1)), 343.362 + float(ack.group(2))
rest = data[kw2.end() + ack.end():]

ops = []
# label, then title (own leading), authors, heading, abstract, keywords
y = 761.0
ops += emit_line(tokens(LABEL, F_BOLD, BODY, False), X0, y, BODY, BODY * 0.3333, False)
y -= 19.5
words = tokens(TITLE, F_HEAD, HEAD, False)
tl, line, lw = [], [], 0.0
for wd in words:
    ww = rwidth(wd); add = ww + (HEAD * 0.375 if line else 0)
    if line and lw + add > W: tl.append(line); line, lw = [wd], ww
    else: line.append(wd); lw += add
tl.append(line)
for i, ln in enumerate(tl):
    ops += emit_line(ln, X0, y - i * 17.933, HEAD, HEAD * 0.375, False)
y -= (len(tl) - 1) * 17.933
y -= 28.0
ops += [f'/F43 {BODY} Tf', f'1 0 0 1 179.625 {y:.3f} Tm', author_tj]
y -= 32.0
ops += [f'/F49 {HEAD} Tf', f'1 0 0 1 70.866 {y:.3f} Tm', '[(Abstract)]TJ']
y -= 25.0
space = BODY * 0.3333
GAP = LEAD + 1.6
for k, para in enumerate(ABSTRACT):
    if k: y -= GAP
    o, y, _ = paragraph(tokens(para, F_REG, BODY), y, BODY, space)
    ops += o
y -= GAP
label = [(F_BOLD, BODY, 0.0, [F_BOLD.code(g) for g in glyphs('Keywords:', F_BOLD, False)])]
lab_w = word_width(label) + 0.442 * BODY
o, y_end, _ = paragraph(tokens(KEYWORDS, F_REG, BODY), y, BODY, space, first_extra=(None, lab_w))
ops += emit_line([label], X0, y, BODY, space, False)
ops += o
new_ack_y = y_end - 36.0
shift = new_ack_y - ack_y
print(f'title lines {len(tl)}, keywords end y={y_end:.2f}, Acknowledgement moves {shift:+.2f} pt')

# page number: relative Td after the last line -> absolute, never shifted
pn = re.search(r'([\d.]+) (-?[\d.]+) Td \[\((\d+)\)\]TJ\s*0 g 0 G\s*ET\s*$', rest)
assert pn, 'page number not found'
last_tm = list(re.finditer(r'(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) Tm', rest))[-1]
pn_x = float(last_tm.group(5)) + float(pn.group(1)); pn_y = float(last_tm.group(6)) + float(pn.group(2))
rest = rest[:pn.start()] + f'1 0 0 1 {pn_x:.3f} {pn_y:.3f} Tm [({pn.group(3)})]TJ\n0 g 0 G\nET\n'
lowest = float(last_tm.group(6)) + shift
print(f'page number at y={pn_y:.2f}; last text line now at y={lowest:.2f}')
assert lowest > pn_y + 20, 'text would collide with the page number'
head_part = data[:t_start]
new_block = '\n'.join(ops)
ack_part = f'/F49 14.3462 Tf 1 0 0 1 {ack_x:.3f} {ack_y:.3f} Tm {ack.group(3)}' + rest
if shift:
    def mv(mm):
        a, b, c, d, e, f = map(float, mm.groups())
        if abs(f - pn_y) < 0.01: return mm.group(0)          # page number stays put
        return f'{a:g} {b:g} {c:g} {d:g} {e:.3f} {f + shift:.3f} Tm'
    ack_part = re.sub(r'(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) Tm', mv, ack_part)
p1_data = head_part + new_block + '\n' + ack_part
st = StreamObject(); st.set_data(p1_data.encode('latin-1'))
p1.replace_contents(st)
w.add_metadata({'/Title': TITLE})
with open(OUT, 'wb') as fh:
    w.write(fh)
print('wrote', OUT)
