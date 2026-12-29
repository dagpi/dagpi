import { platforms } from '../core/params.js';

// Smallest box around everything visible, over all frames: one box, or the picture would jitter.
// Only the w x h pixels from left, top are looked at; the box counts from there.
function visible({ w: line, frames }, left, top, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1, cut = false;
  for (const d of frames) {
    for (let y = 0; y < h; y++) {
      const row = ((top + y) * line + left) * 4 + 3;
      let l = 0, r = w - 1;
      while (l < w && d[row + l * 4] < 24) l++;
      if (l === w) { cut = true; continue; }
      while (d[row + r * 4] < 24) r--;
      if (l > 0 || r < w - 1) cut = true;
      if (l < x0) x0 = l; if (r > x1) x1 = r; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? { x: 0, y: 0, w, h, cut: false } : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, cut };
}

export default {
  name: 'emoji', title: 'Emoji', group: 'size',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 128, web: 128 },
  reads: 512, // it cuts edges away, so a server has to fetch more than comes out
  params: [
    { name: 'for', type: 'choice', choices: Object.keys(platforms), default: 'discord-emoji' },
    // Left open, cut-out pictures are shown whole and photos fill the square.
    { name: 'fit', type: 'choice', choices: ['cover', 'contain'] },
  ],
  // Runs before the picture is resized. It sees all frames, and asks for a copy that is large
  // enough to stay sharp once the empty border is gone.
  pick({ clip, p, raw }) {
    // A size of one's own asks for a square picture, not for a particular platform.
    if (p.size && !raw?.for) p.for = '';
    // Banners slimmer than 8:1 arrive at draw() in that shape: cut around the middle, or with
    // empty edges when they are to be shown whole.
    const all = p.fit === 'contain', bound = all ? Math.max : Math.min, k = all ? 1 / 8 : 8;
    const w = bound(clip.w, clip.h * k), h = bound(clip.h, clip.w * k), left = (clip.w - w) / 2, top = (clip.h - h) / 2;
    const box = all ? visible(clip, 0, 0, clip.w, clip.h) : visible(clip, left | 0, top | 0, w, h);
    if (all) { box.x -= left; box.y -= top; }
    const whole = p.fit ? all : box.cut;
    const side = whole ? Math.max(box.w, box.h) : Math.min(box.w, box.h);
    p.out = p.size ?? platforms[p.for].w;
    p.cut = [box.x / w, box.y / h, box.w / w, box.h / h];
    p.whole = whole;
    p.margin = box.cut ? 0.015 : 0;
    p.size = Math.min(1024, Math.ceil(p.out * Math.max(w, h) / side));
    return 'emoji';
  },
  shape: ({ p }) => ({ w: p.out, h: p.out }),
  draw({ stage, a, p }) {
    const s = stage.w, room = s * (1 - 2 * p.margin), [x, y, w, h] = p.cut, bw = w * a.w, bh = h * a.h;
    const k = p.whole ? Math.min(room / bw, room / bh) : Math.max(room / bw, room / bh);
    // What sticks out of the square is cut evenly from both sides.
    const cw = Math.min(bw, room / k), ch = Math.min(bh, room / k);
    stage.image(a, { x: (s - cw * k) / 2, y: (s - ch * k) / 2, w: cw * k, h: ch * k, crop: [x * a.w + (bw - cw) / 2, y * a.h + (bh - ch) / 2, cw, ch] });
  },
};
