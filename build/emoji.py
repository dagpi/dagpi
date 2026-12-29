"""Writes every picture in Noto Color Emoji as a 72 pixel palette PNG.

  python -X utf8 build/emoji.py

The results are in assets/emoji already. To make them again, put NotoColorEmoji.ttf and
NotoColorEmoji-LICENSE.txt into the folder fonts, or name another one in DAGPI_FONTS.

The name is the code point sequence in lower case hex joined with '-', without
U+FE0F: emoji/1f469-200d-1f680.png.
"""
import io
import os
import shutil
from concurrent.futures import ProcessPoolExecutor

from fontTools.ttLib import TTFont
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.environ.get("DAGPI_FONTS") or os.path.join(ROOT, "fonts")
OUT = os.path.join(ROOT, "assets", "emoji")
SIDE = 72


def sequences(font):
    """glyph name -> code point sequences that lead to it"""
    parts, out = {}, {}
    for cp, g in font.getBestCmap().items():
        parts.setdefault(g, cp)
        out.setdefault(g, []).append((cp,))
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for st in lookup.SubTable:
            for first, ligs in getattr(st, "ligatures", {}).items():
                for lig in ligs:
                    names = [first] + lig.Component
                    if all(n in parts for n in names):
                        out.setdefault(lig.LigGlyph, []).append(tuple(parts[n] for n in names))
    return out


def shrink(data):
    im = Image.open(io.BytesIO(data)).convert("RGBA")
    # The drawings are 136 x 128; a square keeps flags whole and the engine simple.
    side = max(im.size)
    square = Image.new("RGBA", (side, side))
    square.paste(im, ((side - im.width) // 2, (side - im.height) // 2))
    small = square.resize((SIDE, SIDE), Image.LANCZOS)
    best = small.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    out = io.BytesIO()
    best.save(out, "PNG", optimize=True)
    return out.getvalue()


def main():
    font = TTFont(os.path.join(SRC, "NotoColorEmoji.ttf"), lazy=True)
    pictures = font["CBDT"].strikeData[0]
    jobs = {}
    for glyph, seqs in sequences(font).items():
        if glyph not in pictures:
            continue
        for seq in seqs:
            if len(seq) == 1 and (seq[0] < 0xA9 or 0xE000 <= seq[0] < 0xF900 or seq[0] >= 0xE0000):
                continue
            jobs["-".join("%x" % c for c in seq if c != 0xFE0F)] = glyph
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(OUT)
    glyphs = sorted(set(jobs.values()))
    with ProcessPoolExecutor(8) as pool:
        done = dict(zip(glyphs, pool.map(shrink, (pictures[g].imageData for g in glyphs), chunksize=64)))
    total = 0
    for name, glyph in jobs.items():
        with open(os.path.join(OUT, name + ".png"), "wb") as f:
            total += f.write(done[glyph])
    with open(os.path.join(SRC, "NotoColorEmoji-LICENSE.txt"), encoding="utf-8") as f:
        text = f.read().strip()
    with open(os.path.join(OUT, "LICENSE"), "w", encoding="utf-8", newline="\n") as f:
        f.write("Emoji pictures from Noto Color Emoji, scaled to 72 pixels. %s\n\n%s\n" % (font["name"].getDebugName(0), text))
    print(len(jobs), "files", len(glyphs), "pictures", round(total / 1e6, 2), "MB")


if __name__ == "__main__":
    main()
