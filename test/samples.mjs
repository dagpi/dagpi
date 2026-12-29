// Pictures the tests and tools feed to effects. Everything is made here, no files needed.
import { Stage } from '../engine/core/stage.js';
import { load } from '../engine/core/art.js';
import { env } from './env.mjs';

const clip = (w, h, draw, frames = 1, delay = 80) => {
  const out = { w, h, frames: [], delays: [] };
  for (let i = 0; i < frames; i++) {
    const s = new Stage(w, h);
    draw(s, i / frames);
    out.frames.push(s.d);
    out.delays.push(frames > 1 ? delay : 0);
  }
  return out;
};

// Soft colours, texture and hard shapes together: roughly what a photo asks of an encoder.
function scene(s, t) {
  const { w, h, d } = s, u = Math.min(w, h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const grain = (Math.imul(x * 7919 + y * 104729, 2654435761) >>> 28) - 8;
    d[i] = 120 + 80 * Math.sin(x / u * 5 + t * 6.283) + grain;
    d[i + 1] = 110 + 70 * Math.cos(y / u * 4) + grain;
    d[i + 2] = 150 + 60 * Math.sin((x + y) / u * 3) + grain;
    d[i + 3] = 255;
  }
  face(s, t);
}

function face(s, t) {
  const { w, h } = s, u = Math.min(w, h), x = w / 2 + Math.sin(t * 6.283) * u * 0.08, y = h / 2;
  const ink = 0x1e2328, line = Math.max(1, u * 0.03);
  s.ellipse(x, y, u * 0.36, u * 0.38, { fill: 0xf5b93a, stroke: ink, width: line });
  s.ellipse(x - u * 0.14, y - u * 0.06, u * 0.045, u * 0.06, { fill: ink });
  s.ellipse(x + u * 0.14, y - u * 0.06, u * 0.045, u * 0.06, { fill: ink });
  s.line([x - u * 0.12, y + u * 0.14, x, y + u * 0.19, x + u * 0.12, y + u * 0.14], { stroke: ink, width: line });
}

export const samples = {
  square: clip(256, 256, scene),
  wide: clip(400, 120, scene),
  tall: clip(110, 380, scene),
  clear: clip(200, 200, face),
  dot: clip(1, 1, s => s.clear(0x3366cc)),
  moving: clip(128, 128, scene, 20),
};

// The mascots, from the packed drawings.
export async function mascot(name = 'pi-calm') {
  const art = await load([`mascot/${name}`], env, 512), s = new Stage(512, 512, { art });
  s.clear(0xbfe3f3).art(`mascot/${name}`, {});
  return { w: 512, h: 512, frames: [s.d], delays: [0] };
}

// A usable value for every required parameter.
export function sampleParams(effect) {
  const out = {};
  for (const p of effect.params || []) {
    if (p.name === 'top_text') out[p.name] = 'When the bot';
    else if (p.name === 'bottom_text') out[p.name] = 'works first time';
    else if (p.name === 'username') out[p.name] = 'Pi the Pup';
    else if (p.type === 'text') out[p.name] = 'Good dogs write short messages';
    else if (p.required && p.type === 'country') out[p.name] = 'us';
    else if (p.required && p.type === 'choice') out[p.name] = p.choices[0];
    else if (p.required && p.type === 'colour') out[p.name] = '#12608f';
    else if (p.required && p.type === 'bool') out[p.name] = 'true';
    else if (p.required) out[p.name] = p.min ?? 1;
  }
  return out;
}
