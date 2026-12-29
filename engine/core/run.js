import { load } from './art.js';
import { EngineError } from './error.js';
import { parse, platforms } from './params.js';
import { contain, cover, hash, picture, random, resize } from './pixels.js';
import { read } from './read.js';
import { settle, Stage } from './stage.js';
import { TextEngine } from './text.js';
import { apng, fit, gif, png } from './write.js';

const FONTS = ['meme', 'sans', 'hand', 'mono'];
const LEAST = 20; // ms, the shortest delay viewers respect
const SLIMMEST = 8; // long banners are cut to 8:1, so every effect has room to draw
const FRAMES = { api: 20, web: 60 };
// A moving input costs a still effect many full pictures, so the API makes them smaller.
const MOVING_STILL = { api: 256, web: 512 };

const missing = name => new EngineError(422, `Field required: ${name}`, { loc: ['query', name], type: 'value_error.missing' });
const total = clip => clip.delays.reduce((a, b) => a + b, 0);

// ---- input ----

function wholeSize(clip, size) {
  const ratio = Math.min(SLIMMEST, Math.max(1 / SLIMMEST, clip.w / clip.h));
  return ratio >= 1 ? [size, Math.round(size / ratio)] : [Math.round(size * ratio), size];
}

// Hands out frames of a clip at the size the effect draws in. Only the last one is kept: a run
// moves forward through a clip and never needs older frames again.
function feed(clip, effect, size, mode) {
  const still = clip.frames.length === 1, length = still ? 0 : total(clip) || 1;
  const [w, h] = effect.input === 'whole' ? wholeSize(clip, size) : [size, size];
  const slim = Math.max(clip.w / clip.h, clip.h / clip.w) > SLIMMEST;
  let held = -1, pic = null;
  const at = k => {
    if (k === held) return pic;
    held = k;
    const raw = picture(clip.w, clip.h, clip.frames[k]);
    if (clip.w === w && clip.h === h) pic = raw;
    else pic = mode === 'contain' && (slim || effect.input !== 'whole') ? contain(raw, w, h) : cover(raw, w, h);
    return settle(pic);
  };
  return {
    at,
    on(ms) {
      if (still) return at(0);
      let left = ms % length, k = 0;
      while (k < clip.delays.length - 1 && left >= clip.delays[k]) left -= clip.delays[k++];
      return at(k);
    },
  };
}

// ---- timing: which moment every output frame shows, and for how long ----

function schedule(effect, p, clip, target) {
  if (effect.frames) {
    const length = effect.seconds * 1000 / p.speed;
    const n = Math.max(2, Math.min(effect.frames[target], Math.floor(length / LEAST)));
    // Rounded on the running total, so ten frames of 0.6 s stay 0.6 s.
    const cut = i => Math.round(length * i / n / 10) * 10;
    return Array.from({ length: n }, (_, i) => ({ ms: cut(i), delay: Math.max(LEAST, cut(i + 1) - cut(i)) }));
  }
  const count = clip.frames.length;
  if (count === 1) return [{ ms: 0, delay: 0 }];
  // Played faster, frames below the shortest delay are left out: they could not be shown in time.
  const n = Math.min(count, FRAMES[target], Math.max(2, Math.floor(total(clip) / p.speed / LEAST))), out = [];
  let ms = 0;
  for (let i = 0; i < n; i++) {
    const from = Math.floor(i * count / n), to = Math.floor((i + 1) * count / n);
    let delay = 0;
    for (let k = from; k < to; k++) delay += clip.delays[k];
    out.push({ ms, k: from, delay: Math.max(LEAST, delay / p.speed) });
    ms += delay;
  }
  return out;
}

// ---- memory ----

// Fresh memory costs more time than drawing into it, so the frames of a finished file are used again.
const spare = [];
const SPARE = 6 << 20; // bytes
let spareBytes = 0;

function take(bytes) {
  for (let i = spare.length - 1; i >= 0; i--) {
    if (spare[i].byteLength !== bytes) continue;
    spareBytes -= bytes;
    const buffer = spare[i];
    spare[i] = spare[spare.length - 1];
    spare.pop();
    return buffer;
  }
  return null;
}

function giveBack(frames) {
  for (const { buffer } of frames) {
    if (spareBytes + buffer.byteLength > SPARE) {
      // Other sizes are in demand now: start over with these.
      spare.length = spareBytes = 0;
      if (buffer.byteLength > SPARE) return;
    }
    spare.push(buffer);
    spareBytes += buffer.byteLength;
  }
}

// ---- one effect ----

async function play(effect, p, clips, env, target, artSize) {
  const [first, second] = clips;
  const place = p.for ? platforms[p.for] : null;
  const usual = !effect.frames && first.frames.length > 1 ? Math.min(MOVING_STILL[target], effect.size[target]) : effect.size[target];
  const size = p.size ?? (place ? place.w : usual);
  const plan = schedule(effect, p, first, target);
  const source = feed(first, effect, size, p.fit), other = second ? feed(second, effect, size, p.fit) : null;

  const need = v => (typeof v === 'function' ? v(p) : v) || [];
  const strings = [...need(effect.words), ...(effect.params || []).filter(q => q.type === 'text').map(q => p[q.name])].filter(Boolean);
  let text = null;
  if (strings.length || effect.fonts) {
    text = new TextEngine(env);
    await text.prepare(strings, { fonts: effect.fonts || FONTS });
    // A name may be missing from a card, but an empty speech bubble needs an explanation.
    const mute = (effect.params || []).find(q => q.type === 'text' && q.name !== 'username' && p[q.name] && !text.knows(p[q.name], (effect.fonts || FONTS)[0]));
    if (mute) throw new EngineError(422, 'There are no letters for this text yet. Latin, Greek, Cyrillic, Arabic, Hebrew, Thai, Chinese, Japanese and Korean can be drawn.', { loc: ['query', mute.name], type: 'value_error.letters' });
  }
  const art = await load(need(effect.art), env, artSize || (target === 'web' || size > 256 ? 512 : 256));
  const pics = [];
  for (const name of need(effect.assets)) {
    const u8 = await env.asset(name);
    if (!u8) throw new EngineError(422, `There is no flag for ${name.replace(/^.*\/|\.\w+$/g, '')}. Use a two-letter country code such as us or jp.`, { loc: ['query', 'country'], type: 'value_error.country' });
    const clip = await read(u8, env, { maxFrames: 1, max: 512 });
    pics.push(pics[name] = settle(picture(clip.w, clip.h, clip.frames[0])));
  }

  const start = source.at(0);
  const measure = (str, opts) => {
    if (!text) throw new Error(`${effect.name}: no text is prepared, list it under words`);
    return text.measure(str, opts);
  };
  const box = effect.shape ? effect.shape({ a: start, p, size, measure }) : start;
  const w = Math.max(1, Math.round(box.w)), h = Math.max(1, Math.round(box.h));
  // Chance depends on the picture and the effect only, so the same request gives the same file.
  const seed = hash(start.d) ^ Math.imul(hash(Uint8Array.from(effect.name, c => c.charCodeAt(0))), 31);

  const n = plan.length, frames = [], delays = [];
  let stored = new Map(), a = null, b = null;
  const memo = (key, fn) => {
    if (!stored.has(key)) stored.set(key, fn());
    return stored.get(key);
  };
  for (let i = 0; i < n; i++) {
    const { ms, k, delay } = plan[i], played = effect.frames ? ms * p.speed : ms; // the inputs run faster too
    const nextA = k === undefined ? source.on(played) : source.at(k), nextB = other ? other.on(played) : null;
    // What an effect remembers usually comes from the picture, so a new picture starts afresh.
    if (nextA !== a || nextB !== b) stored = new Map();
    a = nextA; b = nextB;
    const stage = new Stage(w, h, { art, text, buffer: take(w * h * 4) });
    effect.draw({ stage, a, b, p, t: i / n, i, n, rnd: random(seed), memo, pics, web: target === 'web' });
    frames.push(stage.d);
    delays.push(delay);
  }
  return { w, h, frames, delays };
}

// ---- the file ----

function flatten(pic, matte) {
  const under = new Stage(pic.w, pic.h);
  return under.clear(matte).image(pic);
}

async function write(clip, p, env) {
  const moving = clip.frames.length > 1, matte = p.matte;
  const first = () => {
    const pic = picture(clip.w, clip.h, clip.frames[0]);
    return matte ? flatten(pic, matte) : pic;
  };
  if (p.for) {
    const { type, ...limits } = platforms[p.for];
    const kind = p.format || (moving ? type : 'png');
    const source = matte && kind !== 'gif' ? { ...clip, frames: clip.frames.map(d => flatten(picture(clip.w, clip.h, d), matte).d) } : clip;
    const made = await fit(source, { ...limits, type: kind, matte }, {}, env);
    return { bytes: made.bytes, kind, clip: made.clip };
  }
  const kind = p.format || (moving ? 'gif' : 'png');
  if (kind === 'gif') return { bytes: await gif(clip, { matte }, env), kind, clip };
  if (kind === 'png') return { bytes: await png(first(), {}, env), kind, clip: { ...clip, frames: clip.frames.slice(0, 1) } };
  const source = matte ? { ...clip, frames: clip.frames.map(d => flatten(picture(clip.w, clip.h, d), matte).d) } : clip;
  return { bytes: await apng(source, {}, env), kind, clip };
}

/**
 * chain:  effect objects, played one after the other
 * clips:  decoded inputs, the second person last
 * raw:    parameters, one object for all or an array with one per effect
 * artSize: which pack of drawings to use, 256 or 512; without it the one that suits the output
 * find:   looks an effect up by name, for effects that hand over to another one
 * output: 'file' -> { bytes, type, w, h, frames }, 'clip' -> { clip }
 */
export async function runChain(chain, clips, raw, env, { target = 'api', output = 'file', artSize, find } = {}) {
  let list = clips, last = null;
  const drawn = [];
  for (let i = 0; i < chain.length; i++) {
    let effect = chain[i], p = parse(effect, Array.isArray(raw) ? raw[i] : raw);
    if (!list[0]) throw missing('url');
    // One shared `speed` counts once, not again for every still effect laid on top.
    if (i > 0 && !effect.frames && !Array.isArray(raw)) p.speed = 1;
    if (effect.pick) {
      // Some effects only choose: the same picture always leads to the same choice.
      const name = effect.pick({ hash: hash(list[0].frames[0]), clip: list[0], p, raw: Array.isArray(raw) ? raw[i] : raw });
      effect = find(name);
      p = { ...parse(effect, {}), ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null)) };
    }
    if ((effect.people || 1) > 1 && !list[1]) throw missing('url2');
    list = [await play(effect, p, list.slice(0, (effect.people || 1) + (effect.optional || 0)), env, target, artSize), ...clips.slice(1)];
    last = p;
    drawn.push(...list[0].frames);
  }
  if (output === 'clip') return { clip: list[0] };
  const made = await write(list[0], last, env);
  giveBack(drawn);
  return { bytes: made.bytes, type: made.kind === 'gif' ? 'image/gif' : 'image/png', w: made.clip.w, h: made.clip.h, frames: made.clip.frames.length };
}
