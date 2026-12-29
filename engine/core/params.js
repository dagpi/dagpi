import { EngineError } from './error.js';
import { rgba } from './pixels.js';

const KB = 1024;

// What each place accepts. `type` is the file it wants for something that moves. `exact`: the file
// measures w x h, nothing else is taken. `square`: any square up to that size.
export const platforms = {
  'discord-emoji': { w: 128, h: 128, bytes: 256 * KB, type: 'gif', square: true },
  'discord-sticker': { w: 320, h: 320, bytes: 512 * KB, seconds: 5, type: 'apng', exact: true },
  slack: { w: 128, h: 128, bytes: 128 * KB - 1, frames: 50, type: 'gif', square: true },
  twitch: { w: 112, h: 112, bytes: 1024 * KB, frames: 60, type: 'gif', exact: true },
  teams: { w: 128, h: 128, bytes: 256 * KB - 1, type: 'gif', square: true },
};

// Every effect takes these. An effect that lists one of the names itself replaces the entry,
// for example to give it another default.
export const common = [
  { name: 'size', type: 'int', min: 32, max: 512 },
  { name: 'speed', type: 'number', min: 0.25, max: 4, default: 1 },
  { name: 'format', type: 'choice', choices: ['gif', 'png', 'apng'] },
  { name: 'for', type: 'choice', choices: Object.keys(platforms) },
  { name: 'matte', type: 'colour' },
  { name: 'fit', type: 'choice', choices: ['cover', 'contain'], default: 'cover' },
];

export function paramsOf(effect) {
  const own = effect.params || [];
  return own.concat(common.filter(c => !own.some(p => p.name === c.name)));
}

const NAMED = {
  black: '#000000', white: '#ffffff', red: '#c22f1f', green: '#2e8b57', blue: '#12608f',
  yellow: '#f5b93a', orange: '#f08a24', pink: '#f4a6c0', purple: '#7d5ba6', grey: '#9aa5ad', gray: '#9aa5ad',
};

const bad = (p, message, type) => new EngineError(422, message, { loc: ['query', p.name], type });
const list = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}` : `${a[0]}`);

function number(p, s) {
  const v = Number(s), whole = p.type === 'int';
  if (s === '' || !Number.isFinite(v) || (whole && !Number.isInteger(v))) {
    throw bad(p, `${p.name} must be a ${whole ? 'whole ' : ''}number`, whole ? 'type_error.integer' : 'type_error.float');
  }
  const { min = -Infinity, max = Infinity } = p;
  if (v < min || v > max) {
    const range = max === Infinity ? `at least ${min}` : min === -Infinity ? `at most ${max}` : `between ${min} and ${max}`;
    throw bad(p, `${p.name} must be ${range}`, 'value_error.number.range');
  }
  return v;
}

const read = {
  int: number,
  number,
  bool(p, s) {
    const v = s.toLowerCase();
    if (/^(1|true|yes|on)$/.test(v)) return true;
    if (/^(0|false|no|off)$/.test(v)) return false;
    throw bad(p, `${p.name} must be true or false`, 'type_error.bool');
  },
  choice(p, s) {
    const v = s.toLowerCase(), hit = p.choices.find(c => String(c).toLowerCase() === v);
    if (hit === undefined) throw bad(p, `${p.name} must be ${list(p.choices)}`, 'type_error.enum');
    return hit;
  },
  text(p, s) {
    // Control characters have no shape; line breaks stay.
    const clean = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\ufeff]/g, ' ').trim();
    const letters = Array.from(clean), max = p.max || 200;
    // Too long is cut where people can see it, so a chatty user does not break someone's bot.
    return letters.length > max ? `${letters.slice(0, max - 1).join('').trimEnd()}…` : clean;
  },
  colour(p, s) {
    const v = NAMED[s.toLowerCase()] || s.replace(/^(0x|#)?/i, '#');
    try {
      return `#${rgba(v).slice(0, 3).map(c => c.toString(16).padStart(2, '0')).join('')}`;
    } catch {
      throw bad(p, `${p.name} must be a colour such as #f5b93a`, 'value_error.color');
    }
  },
  country(p, s) {
    const v = s.toLowerCase();
    if (!/^[a-z]{2}(-[a-z]{2,3})?$/.test(v)) throw bad(p, `${p.name} must be a two-letter country code such as us`, 'value_error.country');
    return v === 'uk' ? 'gb' : v;
  },
};

// raw: a plain object, a Map or URLSearchParams. Unknown names are ignored, bots send plenty.
export function parse(effect, raw = {}) {
  const get = typeof raw.get === 'function' ? k => raw.get(k) : k => (Object.hasOwn(raw, k) ? raw[k] : undefined);
  const out = {};
  for (const p of paramsOf(effect)) {
    let v;
    for (const name of [p.name, ...(p.aliases || [])]) {
      v = get(name);
      if (v !== undefined && v !== null && String(v).trim() !== '') break;
      v = undefined;
    }
    if (v !== undefined) v = read[p.type](p, p.type === 'text' ? String(v) : String(v).trim());
    if (v === undefined || v === '') {
      if (p.required) throw new EngineError(422, `Field required: ${p.name}`, { loc: ['query', p.name], type: 'value_error.missing' });
      v = p.default ?? (p.type === 'text' ? '' : null);
    }
    out[p.name] = v;
  }
  return out;
}
