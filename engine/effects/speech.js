const INK = 0x1e2328;

// Outline of the bubble hanging from the top edge, and of the tail that points at the face.
function bubble(w, h, left) {
  const deep = Math.min(h * 0.19, w * 0.27), rx = w * 0.57, ry = deep * 1.12, cy = deep - ry, m = left ? 1 : -1, cx = w / 2;
  const body = [];
  for (let i = 0; i < 72; i++) { const a = i / 36 * Math.PI; body.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry); }
  const on = x => cy + ry * Math.sqrt(1 - ((x - cx) / rx) ** 2) - deep * 0.12;
  // Wide at the bubble, bent towards the middle of the picture, where faces are.
  const x0 = cx - m * w * 0.27, x1 = cx - m * w * 0.12, tx = cx - m * w * 0.07, ty = deep + Math.min(h * 0.135, w * 0.2);
  const y0 = on(x0), y1 = on(x1), tail = [];
  const bend = (ax, ay, bx, by, ex, ey) => {
    for (let i = 0; i <= 10; i++) {
      const u = i / 10, v = 1 - u;
      tail.push(ax * v * v + bx * 2 * u * v + ex * u * u, ay * v * v + by * 2 * u * v + ey * u * u);
    }
  };
  bend(x0, y0, x0 + m * w * 0.035, (y0 + ty) / 2 + deep * 0.12, tx, ty);
  bend(tx, ty, x1 - m * w * 0.03, (y1 + ty) / 2, x1, y1);
  return { body, tail, deep };
}

// Average light along the top of the picture, where the bubble goes. Null when nothing is there.
function light({ w, h, d }) {
  let sum = 0, n = 0;
  for (let y = 0; y < h * 0.3; y += 3) for (let x = 0; x < w; x += 3) {
    const i = (y * w + x) * 4;
    if (d[i + 3] > 127) { sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; n++; }
  }
  return n ? sum / n : null;
}

const drawn = new WeakMap(); // parameters of a run -> bubble layers, shared by all frames

export default {
  name: 'speech', title: 'Speech Bubble', group: 'text',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [
    { name: 'style', type: 'choice', choices: ['clear', 'white'], default: 'clear' },
    { name: 'side', type: 'choice', choices: ['left', 'right'], default: 'left' },
  ],
  draw({ stage, a, p }) {
    const { w, h } = stage;
    let made = drawn.get(p);
    if (!made) {
      const { body, tail, deep } = bubble(w, h, p.side === 'left');
      const inside = stage.layer(w, h).poly(body, { fill: 0xffffff }).poly(tail, { fill: 0xffffff });
      // The line stands out from the picture, so the cut shows even where picture and chat match.
      const clear = p.style === 'clear', lum = light(a), stroke = clear && lum !== null && lum < 80 ? 0xb9c4cb : INK;
      const width = Math.max(1.5, Math.min(w, h) * 0.011) * 2;
      const line = stage.layer(w, h).poly(body, { stroke, width }).poly(tail, { stroke, width });
      drawn.set(p, made = { inside, line, clear, end: Math.min(h, Math.ceil(deep + h * 0.2)) });
    }
    stage.image(a).image(made.line);
    if (!made.clear) { stage.image(made.inside); return; }
    // Only the alpha goes down: the colour under a half clear edge stays, so no halo appears.
    const d = stage.d, cut = made.inside.d;
    for (let i = 3, end = w * made.end * 4; i < end; i += 4) if (cut[i]) d[i] = d[i] * (255 - cut[i]) / 255;
  },
};
