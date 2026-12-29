import { EngineError } from './error.js';
import { picture } from './pixels.js';
import { settle } from './stage.js';
import { bytes, give, grab, kernel, mark, open as room, release } from '../kernel/index.js';

// A pack holds every drawing at one canvas size, cut to its visible part. Layout, little endian:
//   'DART', u16 canvas, u16 count, then per drawing:
//   u8 name length, name, u16 x y w h, u32 offset, u32 length
// A drawing is a zlib stream: u8 colours - 1, straight RGBA colours, then pixels row by row.
// A pixel byte below 128 is one pixel of that colour; with the top bit set a run length follows
// (7 bits a byte, low part first).

const packs = new WeakMap(); // bytes -> parsed pack, so a worker decodes each drawing once
const perEnv = new WeakMap(); // env -> size -> pack
const ROOM = 16 << 20; // bytes of decoded drawings kept per pack; one effect needs a few megabytes

function open(u8) {
  let pack = packs.get(u8);
  if (pack) return pack;
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 8 || v.getUint32(0, true) !== 0x54524144) throw new EngineError(500, 'The drawings could not be read');
  const canvas = v.getUint16(4, true), count = v.getUint16(6, true), index = new Map();
  for (let i = 0, p = 8; i < count; i++) {
    let name = '';
    for (let n = u8[p++]; n > 0; n--) name += String.fromCharCode(u8[p++]);
    const n = k => v.getUint16(p + k, true);
    index.set(name, { x: n(0), y: n(2), w: n(4), h: n(6), at: v.getUint32(p + 8, true), size: v.getUint32(p + 12, true) });
    p += 16;
  }
  pack = { u8, canvas, index, ready: new Map(), used: 0 };
  packs.set(u8, pack);
  return pack;
}

function unpack(raw, w, h) {
  const x = kernel(), size = w * h * 4;
  if (x?.wr_unpack && room(raw.length + size)) {
    const from = mark(), at = grab(size);
    x.wr_unpack(give(raw), raw.length, at, w * h);
    release(from);
    return picture(w, h, new Uint8ClampedArray(bytes().buffer.slice(at, at + size)));
  }
  const pic = picture(w, h), out = new Uint32Array(pic.d.buffer), n = w * h;
  const colours = raw[0] + 1, table = new Uint32Array(128);
  for (let i = 0, p = 1; i < colours; i++, p += 4) {
    table[i] = (raw[p] | raw[p + 1] << 8 | raw[p + 2] << 16 | raw[p + 3] << 24) >>> 0;
  }
  for (let i = 0, p = 1 + colours * 4; i < n;) {
    const b = raw[p++];
    if (b < 128) { out[i++] = table[b]; continue; }
    let run = 0, shift = 0, k;
    do { k = raw[p++]; run |= (k & 127) << shift; shift += 7; } while (k > 127);
    const end = Math.min(n, i + run), c = table[b & 127];
    if (c === 0) i = end;
    else if (run > 24) { out.fill(c, i, end); i = end; } else while (i < end) out[i++] = c;
  }
  return pic;
}

async function drawing(pack, name, env) {
  const had = pack.ready.get(name);
  if (had) return had;
  const e = pack.index.get(name);
  if (!e) throw new EngineError(500, `The drawing "${name}" is missing`);
  const c = pack.canvas;
  const done = { pic: null, x: e.x / c, y: e.y / c, w: e.w / c, h: e.h / c };
  if (e.w && e.h) {
    const inflated = env.inflate(pack.u8.subarray(e.at, e.at + e.size));
    done.pic = settle(unpack(inflated instanceof Uint8Array ? inflated : await inflated, e.w, e.h));
  }
  const cost = e.w * e.h * 4;
  for (const [old, a] of pack.ready) {
    if (pack.used + cost <= ROOM) break;
    pack.ready.delete(old);
    pack.used -= a.pic ? a.pic.d.length : 0;
  }
  pack.ready.set(name, done);
  pack.used += cost;
  return done;
}

async function packFor(env, size) {
  let sizes = perEnv.get(env);
  if (!sizes) perEnv.set(env, sizes = new Map());
  let pack = sizes.get(size);
  if (!pack) {
    const u8 = await env.asset(`art/${size}.bin`);
    if (!u8) throw new EngineError(500, 'The drawings are missing');
    sizes.set(size, pack = open(u8));
  }
  return pack;
}

// Returns a Map from name to { pic, x, y, w, h }; the box is a fraction of the full canvas.
export async function load(names, env, size = 256) {
  const out = new Map();
  if (!names.length) return out;
  const pack = await packFor(env, size);
  for (const name of names) out.set(name, await drawing(pack, name, env));
  return out;
}
