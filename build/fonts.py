"""Bakes the open fonts into small outline blocks the engine can read.

  python -X utf8 build/fonts.py [meme sans hand mono jp sc]

The results are in assets/glyphs already. To make them again, put Anton, ShantellSans, AtkinsonNext,
AtkinsonMono and the NotoSans files named in the code below, as .ttf, into the folder fonts (or name
another one in DAGPI_FONTS), with their licenses as <name>-OFL.txt. All of them are on Google Fonts.

Block file, little endian (glyphs/<font>/<code point >> 8, hex>.bin):
  u8 version (1), u8 0, u16 glyph count, u16 kern bytes
  count * { u8 low byte, u8 form | flags, i16 advance, u16 body bytes }
  bodies, then kern: { u8 left, u8 pairs, pairs * { u8 right, i8 value / 2 } }
Body: when flag 0x40 is set, u8 n and n * { u8 class | 0x80 if own, i16 x, i16 y };
  then per contour a varint point count, one nibble per point, and the deltas.
  Nibble = on curve << 3 | kind; KINDS lists the byte widths of dx and dy.
Units are 1/1000 em, y up. Forms: see FORMS. Flag 0x80 marks a combining glyph.
"""
import os
import shutil
import struct
import sys
import unicodedata

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.environ.get("DAGPI_FONTS") or os.path.join(ROOT, "fonts")
OUT = os.path.join(ROOT, "assets", "glyphs")

FORMS = {"": 0, "fina": 1, "init": 2, "medi": 3, "lam": 4, "lamfina": 5, "small": 6, "narrow": 7, "short": 8}
KINDS = [(0, 1), (0, 2), (1, 0), (1, 1), (1, 2), (2, 0), (2, 1), (2, 2)]
ANCHORS, MARK = 0x40, 0x80


def load(name, unicodes, axes=None):
    """Subset first: instancing a whole CJK font takes minutes."""
    font = TTFont(os.path.join(SRC, name + ".ttf"))
    options = subset.Options()
    options.layout_features = ["*"]
    options.glyph_names = True
    options.notdef_outline = False
    options.name_IDs = []
    options.hinting = False
    options.drop_tables += ["STAT", "DSIG", "vmtx", "vhea", "VORG", "BASE", "VVAR", "MVAR"]
    if len(unicodes) > 4000:
        options.drop_tables += ["GSUB", "GPOS", "GDEF"]
    sub = subset.Subsetter(options)
    sub.populate(unicodes=unicodes)
    sub.subset(font)
    if axes:
        font = instancer.instantiateVariableFont(font, axes)
    return font


def cmap_of(name):
    return set(TTFont(os.path.join(SRC, name + ".ttf"), lazy=True).getBestCmap())


# --- outlines -------------------------------------------------------------

def contours(font, glyph, dx=0, dy=0):
    glyf = font["glyf"]
    k = 1000 / font["head"].unitsPerEm
    coords, ends, flags = glyf[glyph].getCoordinates(glyf)
    out, start = [], 0
    for end in ends:
        pts = [(round(x * k + dx), round(y * k + dy), f & 1)
               for (x, y), f in zip(coords[start:end + 1], flags[start:end + 1])]
        start = end + 1
        pts = tidy(pts)
        if len(pts) > 2:
            out.append(pts)
    return out


def tidy(pts):
    """Drops repeated points and on-curve points that the format implies anyway."""
    pts = [p for i, p in enumerate(pts) if p[:2] != pts[i - 1][:2] or p[2] != pts[i - 1][2]]
    out = []
    n = len(pts)
    for i, (x, y, on) in enumerate(pts):
        a, b = pts[i - 1], pts[(i + 1) % n]
        if on and not a[2] and not b[2] and abs(a[0] + b[0] - 2 * x) <= 1 and abs(a[1] + b[1] - 2 * y) <= 1:
            continue
        if on and a[2] and b[2] and (x - a[0]) * (b[1] - y) == (y - a[1]) * (b[0] - x) \
                and (x - a[0]) * (b[0] - x) + (y - a[1]) * (b[1] - y) > 0:
            continue
        out.append((x, y, on))
    return out


def varint(n):
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


def width(v):
    return 0 if v == 0 else 1 if -128 <= v < 128 else 2


def pack_outline(shape):
    out = bytearray(varint(len(shape)))
    px = py = 0
    for pts in shape:
        nibbles, data = [], bytearray()
        for x, y, on in pts:
            dx, dy = x - px, y - py
            px, py = x, y
            kind = (width(dx), width(dy))
            if kind == (0, 0):
                kind = (0, 1)
            nibbles.append(on << 3 | KINDS.index(kind))
            for v, size in zip((dx, dy), kind):
                data += v.to_bytes(size, "little", signed=True) if size else b""
        if len(nibbles) & 1:
            nibbles.append(0)
        out += varint(len(pts))
        out += bytes(a | b << 4 for a, b in zip(nibbles[::2], nibbles[1::2]))
        out += data
    return bytes(out)


def pack_block(glyphs, kern):
    """glyphs: { (low, form): (advance, shape, is_mark, [(class, own, x, y)]) }"""
    head, body = bytearray(), bytearray()
    for (low, form), (advance, shape, is_mark, anchors) in sorted(glyphs.items()):
        data = b""
        if anchors:
            data = bytes([len(anchors)]) + b"".join(
                struct.pack("<Bhh", c | (128 if own else 0), x, y) for c, own, x, y in anchors)
        data += pack_outline(shape)
        flags = (ANCHORS if anchors else 0) | (MARK if is_mark else 0)
        head += struct.pack("<BBhH", low, form | flags, advance, len(data))
        body += data
    tail = bytearray()
    left = {}
    for (a, b), v in sorted(kern.items()):
        left.setdefault(a, []).append((b, v))
    for a, pairs in left.items():
        tail += bytes([a, len(pairs)]) + b"".join(struct.pack("<Bb", b, v) for b, v in pairs)
    return struct.pack("<BBHH", 1, 0, len(glyphs), len(tail)) + head + body + tail


# --- layout tables --------------------------------------------------------

def real(st):
    return st.ExtSubTable if hasattr(st, "ExtSubTable") else st


class Shaper:
    """Just enough GSUB and GPOS to bake shapes at build time."""

    def __init__(self, font, script):
        self.font = font
        self.cmap = font.getBestCmap()
        self.scale = 1000 / font["head"].unitsPerEm
        gdef = font["GDEF"].table if "GDEF" in font else None
        self.classes = gdef.GlyphClassDef.classDefs if gdef and gdef.GlyphClassDef else {}
        sets = getattr(gdef, "MarkGlyphSetsDef", None)
        self.sets = [set(c.glyphs) if c else set() for c in sets.Coverage] if sets else []
        self.gsub, self.subs = self.features("GSUB", script)
        self.gpos, self.poss = self.features("GPOS", script)

    def features(self, tag, script):
        if tag not in self.font:
            return [], {}
        table = self.font[tag].table
        records = {s.ScriptTag: s.Script for s in table.ScriptList.ScriptRecord}
        lang = (records.get(script) or records.get("DFLT") or records["latn"]).DefaultLangSys
        out = {}
        for i in lang.FeatureIndex:
            rec = table.FeatureList.FeatureRecord[i]
            out.setdefault(rec.FeatureTag, []).extend(rec.Feature.LookupListIndex)
        return table.LookupList.Lookup, out

    def is_mark(self, g):
        return self.classes.get(g) == 3

    def skips(self, lookup, g):
        if not self.is_mark(g):
            return False
        flag = lookup.LookupFlag
        return bool(flag & 8) or bool(flag & 16 and g not in self.sets[lookup.MarkFilteringSet])

    def near(self, lookup, run, i, step):
        i += step
        while 0 <= i < len(run) and self.skips(lookup, run[i]):
            i += step
        return i if 0 <= i < len(run) else None

    def match(self, lookup, run, i, tests, step):
        """Positions of consecutive glyphs passing tests, or None."""
        out = []
        for test in tests:
            i = self.near(lookup, run, i, step)
            if i is None or not test(run[i]):
                return None
            out.append(i)
        return out

    def substitute(self, tag, run, only=None):
        for index in sorted(set(self.subs.get(tag, []))):
            i = 0
            while i < len(run):
                before = len(run)
                if (only is None or i in only) and not self.skips(self.gsub[index], run[i]):
                    done = self.apply(index, run, i)
                    if done:
                        i += done if len(run) >= before else 1
                        continue
                i += 1
        return run

    def apply(self, index, run, i):
        """Applies one lookup at i; returns how many glyphs to step over, 0 if nothing matched."""
        lookup = self.gsub[index]
        g = run[i]
        for st in map(real, lookup.SubTable):
            kind = type(st).__name__
            if kind == "SingleSubst" and g in st.mapping:
                run[i] = st.mapping[g]
                return 1
            if kind == "MultipleSubst" and g in st.mapping:
                run[i:i + 1] = st.mapping[g]
                return len(st.mapping[g])
            if kind == "LigatureSubst":
                for lig in st.ligatures.get(g, []):
                    at = self.match(lookup, run, i, [lambda x, c=c: x == c for c in lig.Component], 1)
                    if at is not None:
                        run[i] = lig.LigGlyph
                        for j in reversed(at):
                            del run[j]
                        return 1
            if kind in ("ContextSubst", "ChainContextSubst"):
                for back, inp, ahead, records in self.rules(st, g):
                    at = self.match(lookup, run, i, inp, 1)
                    if at is None or self.match(lookup, run, i, back, -1) is None \
                            or self.match(lookup, run, at[-1] if at else i, ahead, 1) is None:
                        continue
                    places = [i] + at
                    for r in records:
                        size = len(run)
                        self.apply(r.LookupListIndex, run, places[r.SequenceIndex])
                        grown = len(run) - size
                        places = [p + grown if n > r.SequenceIndex else p for n, p in enumerate(places)]
                    return max(1, places[-1] - i + 1)
        return 0

    def rules(self, st, g):
        chain = type(st).__name__ == "ChainContextSubst"
        same = lambda names: [lambda x, n=n: x == n for n in names]
        if st.Format == 3:
            covers = lambda cov: [lambda x, s=set(c.glyphs): x in s for c in cov]
            inp = st.InputCoverage if chain else st.Coverage
            if g in inp[0].glyphs:
                yield (covers(st.BacktrackCoverage) if chain else [], covers(inp[1:]),
                       covers(st.LookAheadCoverage) if chain else [], st.SubstLookupRecord)
        elif g in st.Coverage.glyphs:
            if st.Format == 1:
                sets = st.ChainSubRuleSet if chain else st.SubRuleSet
                group = sets[st.Coverage.glyphs.index(g)]
                rules = (group.ChainSubRule if chain else group.SubRule) if group else []
                for r in rules:
                    yield (same(r.Backtrack) if chain else [], same(r.Input),
                           same(r.LookAhead) if chain else [], r.SubstLookupRecord)
            else:
                cls = lambda d, names: [lambda x, n=n: d.classDefs.get(x, 0) == n for n in names]
                inp = st.InputClassDef if chain else st.ClassDef
                sets = st.ChainSubClassSet if chain else st.SubClassSet
                group = sets[inp.classDefs.get(g, 0)]
                rules = (group.ChainSubClassRule if chain else group.SubClassRule) if group else []
                for r in rules:
                    yield (cls(st.BacktrackClassDef, r.Backtrack) if chain else [], cls(inp, r.Input if chain else r.Class),
                           cls(st.LookAheadClassDef, r.LookAhead) if chain else [], r.SubstLookupRecord)

    def anchor(self, lookup, target, mark):
        """Vector from target to mark for one attachment lookup, or None."""
        for st in map(real, lookup.SubTable):
            kind = type(st).__name__
            if kind == "MarkBasePos":
                marks, bases = (st.MarkCoverage, st.MarkArray), (st.BaseCoverage, st.BaseArray.BaseRecord)
                pick = lambda r, c: r.BaseAnchor[c]
            elif kind == "MarkLigPos":
                marks, bases = (st.MarkCoverage, st.MarkArray), (st.LigatureCoverage, st.LigatureArray.LigatureAttach)
                pick = lambda r, c: r.ComponentRecord[-1].LigatureAnchor[c]
            elif kind == "MarkMarkPos":
                marks, bases = (st.Mark1Coverage, st.Mark1Array), (st.Mark2Coverage, st.Mark2Array.Mark2Record)
                pick = lambda r, c: r.Mark2Anchor[c]
            else:
                continue
            if mark in marks[0].glyphs and target in bases[0].glyphs:
                rec = marks[1].MarkRecord[marks[0].glyphs.index(mark)]
                a = pick(bases[1][bases[0].glyphs.index(target)], rec.Class)
                if a:
                    m = rec.MarkAnchor
                    return (a.XCoordinate, a.YCoordinate), (m.XCoordinate, m.YCoordinate)
        return None

    def place(self, run):
        """[(glyph, x, y)] in font units plus the total advance; marks sit on their anchors.
        Runs are logical; a right-to-left base lands left of the ones before it."""
        hmtx = self.font["hmtx"].metrics
        rtl = self.rtl
        pos, base, pen = [], None, 0
        for i, g in enumerate(run):
            if not self.is_mark(g):
                pos.append((pen, 0))
                base = i
                pen += hmtx[g][0]
                continue
            at = (pen, 0)
            hit = False
            for index in self.poss.get("mark", []):
                got = self.anchor(self.gpos[index], run[base], g) if base is not None else None
                if got:
                    (ax, ay), (mx, my) = got
                    at, hit = (pos[base][0] + ax - mx, pos[base][1] + ay - my), True
            for index in self.poss.get("mkmk", []):
                j = self.near(self.gpos[index], run, i, -1)
                got = self.anchor(self.gpos[index], run[j], g) if j is not None and self.is_mark(run[j]) else None
                if got:
                    (ax, ay), (mx, my) = got
                    at, hit = (pos[j][0] + ax - mx, pos[j][1] + ay - my), True
            pos.append(at if hit else (pos[base][0] if base is not None else 0, 0))
        if rtl and pen:
            # Mirror the order of the bases: each cluster moves as one piece.
            shift, left = [], pen
            for i, g in enumerate(run):
                if not self.is_mark(g):
                    left -= hmtx[g][0]
                    delta = left - pos[i][0]
                shift.append(delta)
            pos = [(x + d, y) for (x, y), d in zip(pos, shift)]
        return [(g, x, y) for g, (x, y) in zip(run, pos)], pen

    rtl = False

    def bake(self, run):
        placed, advance = self.place(run)
        shape = []
        for g, x, y in placed:
            shape += contours(self.font, g, x * self.scale, y * self.scale)
        return round(advance * self.scale), shape


def kern_pairs(font, script="latn"):
    """ASCII pairs only; the engine maps accented letters to their base letter."""
    sh = Shaper(font, script)
    ascii_ = {c: sh.cmap[c] for c in range(33, 127) if c in sh.cmap}
    out = {}
    for a, ga in ascii_.items():
        for b, gb in ascii_.items():
            total = 0
            for index in sh.poss.get("kern", []):
                for st in map(real, sh.gpos[index].SubTable):
                    if type(st).__name__ != "PairPos" or ga not in st.Coverage.glyphs:
                        continue
                    value = None
                    if st.Format == 1:
                        for rec in st.PairSet[st.Coverage.glyphs.index(ga)].PairValueRecord:
                            if rec.SecondGlyph == gb:
                                value = rec.Value1
                                break
                        else:
                            continue
                    else:
                        c1, c2 = st.ClassDef1.classDefs.get(ga, 0), st.ClassDef2.classDefs.get(gb, 0)
                        value = st.Class1Record[c1].Class2Record[c2].Value1
                    total += getattr(value, "XAdvance", 0) or 0
                    break
            v = round(total * sh.scale / 2)
            if abs(v) >= 4:
                out[a, b] = max(-128, min(127, v))
    return out


# --- scripts --------------------------------------------------------------

def plain(font, cps, only_marks=()):
    """Glyphs straight from the cmap, no anchors."""
    cmap, hmtx, k = font.getBestCmap(), font["hmtx"].metrics, 1000 / font["head"].unitsPerEm
    out = {}
    for c in cps:
        if c in cmap:
            mark = unicodedata.category(chr(c)) in ("Mn", "Me")
            out[c, 0] = (0 if mark else round(hmtx[cmap[c]][0] * k), contours(font, cmap[c]), mark, [])
    return out


def attach(sh, entries, common=None):
    """entries: { (cp, form): [glyph run] }. Marks with the same attachment classes share a
    number; every base stores where each of those classes goes. `common` limits the classes
    to those some everyday mark uses: the engine centres the rest."""
    k = sh.scale
    marks = {key: run for key, run in entries.items() if all(map(sh.is_mark, run))}
    groups, own, step = {}, {}, {}
    for key, run in marks.items():
        sig, anchor = [], None
        for tag in ("mark", "mkmk"):
            for index in sh.poss.get(tag, []):
                for st in map(real, sh.gpos[index].SubTable):
                    cov, arr = (st.Mark1Coverage, st.Mark1Array) if hasattr(st, "Mark1Coverage") else (st.MarkCoverage, st.MarkArray)
                    if run[0] in cov.glyphs:
                        rec = arr.MarkRecord[cov.glyphs.index(run[0])]
                        if tag == "mark":
                            sig.append((index, rec.Class))
                        anchor = anchor or (rec.MarkAnchor.XCoordinate, rec.MarkAnchor.YCoordinate)
        groups.setdefault(tuple(sig), []).append(key)
        own[key] = anchor or (0, 0)
    order = [sig for sig, keys in groups.items() if sig and (not common or any(cp in common for cp, _ in keys))]
    number = {key: order.index(sig) for sig, keys in groups.items() if sig in order for key in keys}
    probe = {n: groups[sig][0] for n, sig in enumerate(order)}
    out = {}
    for key, run in entries.items():
        advance, shape = sh.bake(run)
        anchors = []
        if key in marks:
            if key in number:
                x, y = own[key]
                anchors.append((number[key], True, round(x * k), round(y * k)))
            advance = 0
        for n, mark in probe.items():
            both = run + marks[mark]
            placed, _ = sh.place(both)
            _, x, y = placed[len(run)]
            if key in marks:
                hits = [sh.anchor(sh.gpos[i], run[-1], marks[mark][0]) for i in sh.poss.get("mkmk", [])
                        if not sh.skips(sh.gpos[i], run[-1])]
                if not any(hits):
                    continue
            elif not (x or y) or sh.is_mark(run[0]):
                continue
            ox, oy = own[mark]
            anchors.append((n, False, round((x + ox) * k), round((y + oy) * k)))
            if key[1] in (FORMS["lam"], FORMS["lamfina"]):
                # Lam comes first in the run; its own vowels hook on under class + 64.
                placed, _ = sh.place(run[:1] + marks[mark] + run[1:])
                anchors.append((n + 64, False, round((placed[1][1] + ox) * k), round((placed[1][2] + oy) * k)))
        out[key] = (advance, shape, key in marks, anchors)
    return out


ALEF = (0x622, 0x623, 0x625, 0x627, 0x671)


def arabic(font):
    sh = Shaper(font, "arab")
    sh.rtl = True

    def formed(cp, form):
        run = sh.substitute("ccmp", [sh.cmap[cp]])
        plain_ = list(run)
        if form:
            sh.substitute(form, run)
        return run, run != plain_

    entries = {}
    for cp in sorted(sh.cmap):
        if not 0x600 <= cp < 0x900:
            continue
        for form in ("", "fina", "init", "medi"):
            run, changed = formed(cp, form)
            if form and not changed:
                continue
            entries[cp, FORMS[form]] = sh.substitute("rlig", run)
    for alef in ALEF:
        for form, name in (("init", "lam"), ("medi", "lamfina")):
            run = formed(0x644, form)[0] + formed(alef, "fina")[0]
            entries[alef, FORMS[name]] = sh.substitute("rlig", run)
            assert not sh.is_mark(run[0]) and len(run) > 1, run
    return attach(sh, entries, {*range(0x64B, 0x656), 0x670})


def thai(font):
    sh = Shaper(font, "thai")
    names = set(font.getGlyphOrder())
    entries = {}
    for cp in range(0xE01, 0xE5C):
        g = sh.cmap.get(cp)
        if not g:
            continue
        entries[cp, 0] = [g]
        for suffix, form in ((".small", "small"), (".narrow", "narrow"), (".short", "short"), (".less", "short")):
            if g + suffix in names:
                entries[cp, FORMS[form]] = [g + suffix]
    return attach(sh, entries)


def hebrew(font):
    sh = Shaper(font, "hebr")
    return attach(sh, {(cp, 0): [g] for cp, g in sh.cmap.items() if 0x590 <= cp < 0x600})


# --- fonts ----------------------------------------------------------------

LATIN = set(range(0x20, 0x250)) | set(range(0x300, 0x370)) | set(range(0x1E00, 0x1F00)) \
    | set(range(0x2010, 0x2060)) | set(range(0x20A0, 0x20D0)) | set(range(0x2100, 0x2200)) \
    | {0x2212, 0x2248, 0x2260, 0x2264, 0x2265, 0x221E, 0xFB01, 0xFB02}
GREEK_CYRILLIC = set(range(0x370, 0x530))
SPACES = {0x00AD, *range(0x2000, 0x2010), *range(0x2028, 0x2030), *range(0x205F, 0x2070), 0xFEFF}


def codec(name, lead, trail):
    out = set()
    for a in lead:
        for b in trail:
            try:
                out.add(ord(bytes([a, b]).decode(name)))
            except (UnicodeDecodeError, TypeError):
                pass
    return {c for c in out if 0x3400 <= c < 0xA000 or 0xF900 <= c < 0xFB00}


def han():
    gb = codec("gb2312", range(0xB0, 0xF8), range(0xA1, 0xFF))
    jis = codec("cp932", [*range(0x81, 0xA0), *range(0xE0, 0xFD)], range(0x40, 0xFD))
    big5 = codec("big5", range(0xA4, 0xC7), range(0x40, 0xFF))
    return gb | big5 - jis, jis


def emoji_cps():
    return {c for c in cmap_of("NotoColorEmoji") if c >= 0x2300}


def write(name, glyphs, kern=None):
    folder = os.path.join(OUT, name)
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    blocks = {}
    for (cp, form), g in glyphs.items():
        if cp not in SPACES:
            blocks.setdefault(cp >> 8, {})[cp & 255, form] = g
    total = 0
    for b, g in sorted(blocks.items()):
        data = pack_block(g, kern if kern and b == 0 else {})
        total += len(data)
        with open(os.path.join(folder, "%02x.bin" % b), "wb") as f:
            f.write(data)
    print(name, len(glyphs), "glyphs", len(blocks), "blocks", total, "bytes", flush=True)


def simple(name, file, axes=None):
    cps = (LATIN | GREEK_CYRILLIC) & cmap_of(file)
    font = load(file, cps, axes)
    write(name, plain(font, cps), kern_pairs(font))


def sans():
    noto = cmap_of("NotoSans")
    skip = {c for c in noto if 0x900 <= c < 0x980 or 0xA8E0 <= c < 0xA900 or 0x1CD0 <= c < 0x1D00 or c >= 0x10000
            or 0xE000 <= c < 0xF900 or 0xFE00 <= c < 0xFE10 or 0xFE20 <= c < 0xFE30}
    emoji = emoji_cps()
    cps = noto - skip - emoji
    axes = {"wght": 600, "wdth": 100}
    font = load("NotoSans", cps, axes)
    glyphs = plain(font, cps)
    kern = kern_pairs(font)
    for file, lo, hi, bake in (("NotoSansArabic", 0x600, 0x900, arabic), ("NotoSansHebrew", 0x590, 0x600, hebrew),
                               ("NotoSansThai", 0xE00, 0xE80, thai)):
        own = {c for c in cmap_of(file) if lo <= c < hi}
        glyphs.update(bake(load(file, own, axes)))
    # Kana, jamo, hangul and symbols: the first East Asian font that has one supplies it.
    seen = {c for c, _ in glyphs} | emoji | skip
    wanted = {c for c in range(0x2000, 0x3400) if not 0x2E80 <= c < 0x3000} | set(range(0xFF01, 0xFFEF)) \
        | set(range(0xAC00, 0xD7A4))
    for file in ("NotoSansJP", "NotoSansKR", "NotoSansSC"):
        own = (cmap_of(file) & wanted) - seen
        if file == "NotoSansKR":
            own |= {c for c in range(0x3131, 0x318F)}
        seen |= own
        glyphs.update(plain(load(file, own, {"wght": 600}), own))
    write("sans", glyphs, kern)


def east(name, file, cps):
    write(name, plain(load(file, cps, {"wght": 600}), cps))


def licence():
    """The CJK files carry Adobe's copyright line, so it is read from the fonts, not assumed."""
    out = ["Glyph outlines derived from the fonts below, converted to a compact outline format.",
           "They stay under the SIL Open Font License 1.1. Reserved Font Names are not used as names here.", ""]
    for title, files in (("meme", ["Anton"]), ("hand", ["ShantellSans"]), ("mono", ["AtkinsonMono"]),
                         ("sans", ["NotoSans", "NotoSansArabic", "NotoSansHebrew", "NotoSansThai", "NotoSansJP",
                                   "NotoSansKR", "NotoSansSC"]), ("jp", ["NotoSansJP"]), ("sc", ["NotoSansSC"])):
        for file in files:
            font = TTFont(os.path.join(SRC, file + ".ttf"), lazy=True)
            out.append("%s: %s. %s" % (title, font["name"].getDebugName(1), font["name"].getDebugName(0)))
    with open(os.path.join(SRC, "NotoSans-OFL.txt"), encoding="utf-8") as f:
        text = f.read()
    out += ["", text[text.index("This Font Software is licensed"):].strip(), ""]
    with open(os.path.join(OUT, "LICENSE"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(out))


JOBS = {
    "meme": lambda: simple("meme", "Anton"),
    "sans": sans,
    "hand": lambda: simple("hand", "ShantellSans", {"wght": 700, "INFM": 0, "BNCE": 0, "SPAC": 0}),
    "mono": lambda: simple("mono", "AtkinsonMono", {"wght": 600}),
    "jp": lambda: east("jp", "NotoSansJP", han()[1]),
    "sc": lambda: east("sc", "NotoSansSC", han()[0]),
}

if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for job in sys.argv[1:] or JOBS:
        JOBS[job]()
    licence()
