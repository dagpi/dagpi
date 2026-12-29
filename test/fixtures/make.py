"""Builds the reader fixtures. Run: python -X utf8 make.py

Each fixture is an image file plus <name>.rgba.z, the zlib-packed RGBA of all frames.
manifest.json lists them. Files Pillow cannot write are packed by hand below and then
checked against Pillow's own decoder.
"""
import io, json, os, random, struct, sys, zlib
from PIL import Image, ImageDraw, ImageOps, ImageSequence

HERE = os.path.dirname(os.path.abspath(__file__))
rnd = random.Random(7)
manifest = []


def save(name, data, frames, size, delays=None, exact=True):
    with open(os.path.join(HERE, name), 'wb') as f:
        f.write(data)
    with open(os.path.join(HERE, name + '.rgba.z'), 'wb') as f:
        f.write(zlib.compress(b''.join(frames), 9))
    manifest.append(dict(name=name, w=size[0], h=size[1], frames=len(frames), delays=delays, exact=exact))


def same(name, a, b):
    """Equal, except for the colour of fully transparent pixels."""
    bad = sum(1 for i in range(0, len(a), 4) if a[i:i + 4] != b[i:i + 4] and (a[i + 3] or b[i + 3]))
    if bad or len(a) != len(b):
        sys.exit(f'{name}: {bad} pixels differ from Pillow')


def photo(w, h):
    im = Image.new('RGB', (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = (int(255 * x / w), int(255 * y / h), int(128 + 100 * ((x // 9 + y // 9) % 2) - 40 * x / w))
    d = ImageDraw.Draw(im)
    d.ellipse((w * .2, h * .2, w * .7, h * .8), fill=(230, 60, 40))
    d.ellipse((w * .4, h * .3, w * .9, h * .7), fill=(40, 90, 220))
    d.rectangle((w * .1, h * .7, w * .5, h * .9), fill=(250, 240, 90))
    return im


# ---------- PNG ----------

ADAM7 = [(0, 0, 8, 8), (4, 0, 8, 8), (0, 4, 4, 8), (2, 0, 4, 4), (0, 2, 2, 4), (1, 0, 2, 2), (0, 1, 1, 2)]
CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}


def chunk(tag, body):
    return struct.pack('>I', len(body)) + tag + body + struct.pack('>I', zlib.crc32(tag + body))


def pack_row(samples, depth):
    if depth == 16:
        return b''.join(struct.pack('>H', s) for s in samples)
    if depth == 8:
        return bytes(samples)
    out, acc, n = bytearray(), 0, 0
    for s in samples:
        acc = acc << depth | s
        n += depth
        if n == 8:
            out.append(acc)
            acc = n = 0
    if n:
        out.append(acc << (8 - n))
    return bytes(out)


def filter_rows(rows, bpp):
    out, prev = bytearray(), None
    for y, row in enumerate(rows):
        prev = prev or bytes(len(row))
        kind = (y * 3 + len(rows)) % 5
        out.append(kind)
        for i, v in enumerate(row):
            a = row[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            p = a + b - c
            pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
            guess = [0, a, b, (a + b) // 2, a if pa <= pb and pa <= pc else b if pb <= pc else c][kind]
            out.append((v - guess) & 255)
        prev = row
    return bytes(out)


def raw_png(pixels, w, h, ctype, depth, woven):
    """pixels[y][x] is a tuple of samples."""
    bpp = max(1, CHANNELS[ctype] * depth // 8)
    flat = lambda row: pack_row([s for px in row for s in px], depth)
    if not woven:
        return filter_rows([flat(r) for r in pixels], bpp)
    out = b''
    for x0, y0, dx, dy in ADAM7:
        rows = [flat(r[x0::dx]) for r in pixels[y0::dy] if r[x0::dx]]
        if rows:
            out += filter_rows(rows, bpp)
    return out


def make_png(w, h, ctype, depth, woven, clear):
    top = (1 << depth) - 1
    n = CHANNELS[ctype]
    pal = [tuple(rnd.randrange(256) for _ in range(3)) for _ in range(min(256, 1 << depth))]
    key = tuple(rnd.randrange(top + 1) for _ in range(n))
    pixels = []
    for y in range(h):
        row = []
        for x in range(w):
            px = tuple(((x * 5 + y * 3 + c * 40) * (top // 255 or 1) + rnd.randrange(4)) % (top + 1) for c in range(n))
            if clear and ctype != 3 and rnd.random() < .2:
                px = key
            row.append(px)
        pixels.append(row)
    if clear and depth == 16:  # differs from the key only in the low byte: must stay opaque
        pixels[0][0] = tuple(v ^ 1 for v in key)
    alphas = [rnd.randrange(256) for _ in range(max(1, len(pal) - 1))]
    out = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, depth, ctype, 0, 0, woven))
    if ctype == 3:
        out += chunk(b'PLTE', b''.join(map(bytes, pal)))
    if clear:
        out += chunk(b'tRNS', bytes(alphas) if ctype == 3 else struct.pack('>%dH' % n, *key))
    packed = zlib.compress(raw_png(pixels, w, h, ctype, depth, woven))
    for i in range(0, len(packed), 700):
        out += chunk(b'IDAT', packed[i:i + 700])
    out += chunk(b'IEND', b'')

    to8 = (lambda v: v >> 8) if depth == 16 else (lambda v: round(v * 255 / top))
    rgba = bytearray()
    for row in pixels:
        for px in row:
            if ctype == 3:
                i = px[0]
                rgba += bytes(pal[i]) + bytes([alphas[i] if clear and i < len(alphas) else 255])
                continue
            v = [to8(s) for s in px]
            a = v[-1] if ctype in (4, 6) else 0 if clear and px == key else 255
            rgba += bytes([v[0]] * 3 if ctype in (0, 4) else v[:3]) + bytes([a])
    return out, bytes(rgba)


for ctype, depths in {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}.items():
    for depth in depths:
        for woven in (0, 1):
            for clear in ((0, 1) if ctype in (0, 2, 3) else (0,)):
                name = f'png-{ctype}-{depth}{"-adam7" if woven else ""}{"-trns" if clear else ""}.png'
                data, rgba = make_png(37, 29, ctype, depth, woven, clear)
                # Pillow clips 16-bit grey, rounds 16-bit keys and does not scale keys of small greys.
                # Those rest on our own truth.
                if not (depth == 16 and (ctype == 0 or clear) or ctype == 0 and depth < 8 and clear):
                    same(name, rgba, Image.open(io.BytesIO(data)).convert('RGBA').tobytes())
                save(name, data, [rgba], (37, 29))
for w, h in ((1, 1), (3, 2), (5, 5), (2, 9)):
    data, rgba = make_png(w, h, 6, 8, 1, 0)
    same('tiny', rgba, Image.open(io.BytesIO(data)).convert('RGBA').tobytes())
    save(f'png-tiny-{w}x{h}.png', data, [rgba], (w, h))

face = photo(128, 128).convert('RGBA')
mask = Image.new('L', (128, 128))
ImageDraw.Draw(mask).ellipse((4, 4, 123, 123), fill=255)
face.putalpha(mask)
buf = io.BytesIO()
face.save(buf, 'PNG')
save('avatar-128.png', buf.getvalue(), [face.tobytes()], face.size)


def sprite(i, w, h, soft=False):
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle((2 + i * 3, 3, 12 + i * 3, 14), fill=(200, 30 * i, 60, 255))
    d.ellipse((20 - i * 2, 8, 34 - i * 2, 26), fill=(20 * i, 160, 220, 120 if soft else 255))
    return im


def make_apng(w, h, frames, hidden=False):
    """frames: (image, x, y, dispose, blend, num, den)"""
    out = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
    out += chunk(b'acTL', struct.pack('>II', len(frames), 0))
    seq = 0
    raw = lambda im: zlib.compress(b''.join(b'\0' + im.tobytes()[y * im.width * 4:(y + 1) * im.width * 4] for y in range(im.height)))
    if hidden:
        out += chunk(b'IDAT', raw(Image.new('RGBA', (w, h), (255, 0, 0, 255))))
    canvas, shots = Image.new('RGBA', (w, h)), []
    for i, (im, x, y, dispose, blend, num, den) in enumerate(frames):
        out += chunk(b'fcTL', struct.pack('>IIIIIHHBB', seq, im.width, im.height, x, y, num, den, dispose, blend))
        seq += 1
        if i == 0 and not hidden:
            out += chunk(b'IDAT', raw(im))
        else:
            out += chunk(b'fdAT', struct.pack('>I', seq) + raw(im))
            seq += 1
        before = canvas.copy()
        canvas.paste(im, (x, y), im if blend else None)
        shots.append(canvas.tobytes())
        if dispose == 1 or (dispose == 2 and i == 0):
            canvas.paste((0, 0, 0, 0), (x, y, x + im.width, y + im.height))
        elif dispose == 2:
            canvas = before
    return out + chunk(b'IEND', b''), shots


for dispose in (0, 1, 2):
    for blend in (0, 1):
        frames = [(sprite(i, 40, 30), 0, 0, dispose, blend, 1, 10) if i == 0 else
                  (sprite(i, 40, 30).crop((i, 2, 36, 28 - i)), i, 2, dispose, blend, i, 20) for i in range(6)]
        hidden = dispose == 1 and blend == 0  # with blend 1 Pillow wrongly paints over the hidden picture
        data, shots = make_apng(40, 30, frames, hidden)
        save(f'apng-dispose{dispose}-blend{blend}.png', data, shots, (40, 30), [100, 50, 100, 150, 200, 250])
        im = Image.open(io.BytesIO(data))
        shift = 1 if hidden else 0  # Pillow counts the hidden still picture as a frame
        for i, shot in enumerate(shots):
            im.seek(i + shift)
            same(f'apng {dispose} {blend} {i}', shot, im.convert('RGBA').tobytes())

# ---------- GIF ----------


def lzw(data, bits):
    clear, stop = 1 << bits, (1 << bits) + 1
    out, acc, n = bytearray(), 0, 0

    def put(code, size):
        nonlocal acc, n
        acc |= code << n
        n += size
        while n >= 8:
            out.append(acc & 255)
            acc >>= 8
            n -= 8

    table, size, nxt = {(i,): i for i in range(clear)}, bits + 1, stop + 1
    put(clear, size)
    cur = ()
    for v in data:
        if cur + (v,) in table:
            cur += (v,)
            continue
        put(table[cur], size)
        if nxt < 4096:
            table[cur + (v,)] = nxt
            if nxt == 1 << size and size < 12:
                size += 1
            nxt += 1
        else:
            put(clear, size)
            table, size, nxt = {(i,): i for i in range(clear)}, bits + 1, stop + 1
        cur = (v,)
    put(table[cur], size)
    if nxt == 1 << size and size < 12:
        size += 1
    put(stop, size)
    if n:
        out.append(acc & 255)
    return bytes([bits]) + b''.join(bytes([len(out[i:i + 255])]) + bytes(out[i:i + 255]) for i in range(0, len(out), 255)) + b'\0'


def make_gif(w, h, count, dispose, woven, local, clear, full=False, noise=1, trailer=True):
    bits = 4
    pal = lambda: [tuple(rnd.randrange(256) for _ in range(3)) for _ in range(1 << bits)]
    shared = pal()
    out = b'GIF89a' + struct.pack('<HHBBB', w, h, 0x80 | bits - 1, 0, 0) + b''.join(map(bytes, shared))
    canvas, shots, delays = [(0, 0, 0, 0)] * (w * h), [], []
    for i in range(count):
        x, y = (0, 0) if i == 0 or full else (rnd.randrange(w // 2), rnd.randrange(h // 2))
        fw, fh = (w, h) if i == 0 or full else (rnd.randrange(1, w - x + 1), rnd.randrange(1, h - y + 1))
        px = [((c // 5 + r // 4 + i) + rnd.randrange(noise)) % 16 for r in range(fh) for c in range(fw)]
        mine = pal() if local and i % 2 else shared
        kind = dispose if dispose is not None else rnd.randrange(1, 4)  # not 0: Pillow then repeats an older disposal
        cs = [0, 1, 2, 5, 11][i % 5]
        delays.append(100 if cs < 2 else cs * 10)
        out += b'\x21\xf9\x04' + struct.pack('<BHBB', kind << 2 | (1 if clear else 0), cs, 3, 0)
        flags = (0x40 if woven else 0) | (0x80 | bits - 1 if mine is not shared else 0)
        out += b',' + struct.pack('<HHHHB', x, y, fw, fh, flags)
        if mine is not shared:
            out += b''.join(map(bytes, mine))
        order = [r for a, b in ((0, 8), (4, 8), (2, 4), (1, 2)) for r in range(a, fh, b)] if woven else range(fh)
        out += lzw([v for r in order for v in px[r * fw:(r + 1) * fw]], bits)
        before = list(canvas)
        for r in range(fh):
            for c in range(fw):
                v = px[r * fw + c]
                if not (clear and v == 3):
                    canvas[(y + r) * w + x + c] = mine[v] + (255,)
        shots.append(b''.join(map(bytes, canvas)))
        if kind == 2:
            for r in range(fh):
                for c in range(fw):
                    canvas[(y + r) * w + x + c] = (0, 0, 0, 0)
        elif kind == 3:
            canvas = before
    return out + (b';' if trailer else b''), shots, delays


def check_gif(name, args, pillow=True):
    data, shots, delays = make_gif(*args)
    if pillow:
        for i, f in enumerate(ImageSequence.Iterator(Image.open(io.BytesIO(data)))):
            same(f'{name} {i}', shots[i], f.convert('RGBA').tobytes())
    save(name, data, shots, args[:2], delays)


for dispose in (0, 1, 2, 3):
    for woven in (0, 1):
        # With nothing transparent Pillow fills cleared areas with a colour; browsers clear them, and so do we.
        check_gif(f'gif-dispose{dispose}{"-woven" if woven else ""}-clear.gif', (40, 30, 6, dispose, woven, 1, 1))
        check_gif(f'gif-dispose{dispose}{"-woven" if woven else ""}-solid.gif', (40, 30, 6, dispose, woven, 0, 0), dispose < 2)
check_gif('gif-mixed.gif', (40, 30, 24, None, 0, 1, 1))
check_gif('gif-noise.gif', (150, 90, 2, 1, 0, 0, 0, True, 16))
check_gif('gif-1x1.gif', (1, 1, 1, 0, 0, 0, 0))

frames = [ImageOps.expand(photo(100, 100).rotate(i * 30), 14, (30, 30, 40)).quantize(64) for i in range(12)]
buf = io.BytesIO()
frames[0].save(buf, 'GIF', save_all=True, append_images=frames[1:], duration=60, loop=0, optimize=False)
shots = [f.convert('RGBA').tobytes() for f in ImageSequence.Iterator(Image.open(buf))]
save('avatar-128.gif', buf.getvalue(), shots, (128, 128), [60] * 12)

# ---------- JPEG ----------


def jpeg(name, im, patch=None, turn=None, **options):
    if turn:
        exif = Image.Exif()
        exif[0x112] = turn
        options['exif'] = exif
    buf = io.BytesIO()
    im.save(buf, 'JPEG', **{'quality': 88, **options})
    data = buf.getvalue()
    if patch:
        data = patch(data)
    out = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
    save(name, data, [out.convert('RGB').convert('RGBA').tobytes()], out.size, exact=False)


def sampling(data):
    """4:2:2 to 4:4:0. On a square picture both have as many MCUs, so the stream stays valid."""
    at = max(data.find(b'\xff\xc0'), data.find(b'\xff\xc2'))
    assert data[at + 11] == 0x21
    return data[:at + 11] + b'\x12' + data[at + 12:]


def ycck(data):
    at = data.find(b'Adobe')
    return data[:at + 11] + b'\x02' + data[at + 12:]


shot = photo(101, 75)
for progressive in (False, True):
    p = '-prog' if progressive else ''
    for sub, label in ((0, '444'), (1, '422'), (2, '420')):
        jpeg(f'jpeg-{label}{p}.jpg', shot, subsampling=sub, progressive=progressive)
    jpeg(f'jpeg-440{p}.jpg', photo(96, 96), sampling, subsampling=1, progressive=progressive)
    jpeg(f'jpeg-grey{p}.jpg', shot.convert('L'), progressive=progressive)
    jpeg(f'jpeg-cmyk{p}.jpg', shot.convert('CMYK'), progressive=progressive)
    jpeg(f'jpeg-ycck{p}.jpg', shot.convert('CMYK'), ycck, progressive=progressive)
    jpeg(f'jpeg-restart{p}.jpg', shot, restart_marker_blocks=3, progressive=progressive)
    jpeg(f'jpeg-low{p}.jpg', shot, quality=12, progressive=progressive)
    jpeg(f'jpeg-best{p}.jpg', shot, quality=100, optimize=True, subsampling=0, progressive=progressive)
jpeg('jpeg-restart-rows.jpg', shot, restart_marker_rows=1)
jpeg('jpeg-rgb.jpg', shot, keep_rgb=True)
jpeg('jpeg-1x1.jpg', photo(1, 1))
for turn in range(1, 9):
    jpeg(f'jpeg-turn{turn}.jpg', photo(70, 45), turn=turn)
jpeg('avatar-256.jpg', photo(256, 256))
jpeg('avatar-256-prog.jpg', photo(256, 256), progressive=True)

with open(os.path.join(HERE, 'manifest.json'), 'w', newline='\n') as f:
    json.dump(manifest, f, indent=0)
print(len(manifest), 'fixtures')
