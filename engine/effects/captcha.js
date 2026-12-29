const INK = 0x1e2328, HEAD = 0.27;

export default {
  name: 'captcha', title: 'Captcha', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [{ name: 'text', type: 'text', max: 60, required: true }],
  words: ['Select all squares with'],
  fonts: ['hand'],
  art: ['captcha/ring', 'captcha/tick'],
  shape: ({ size }) => ({ w: size, h: size * (HEAD + 0.975) }),
  draw({ stage, a, p, rnd }) {
    const s = stage.w, line = s * 0.018, top = Math.round(s * HEAD), gap = Math.round(s * 0.022), edge = Math.round(s * 0.035);
    const k = line / 2 + 1, n = Math.floor((s - 2 * edge - 2 * gap) / 3), x0 = Math.round((s - 3 * n - 2 * gap) / 2), y0 = top;
    stage.round(k, k, s - 2 * k, stage.h - 2 * k, s * 0.03, { fill: 0xffffff, stroke: INK, width: line });
    stage.text('Select all squares with', { x: x0, y: s * 0.032, w: s - 2 * x0, h: s * 0.08, size: s * 0.066, font: 'hand', colour: 0x55606a, align: 'left', valign: 'middle', fit: true, maxLines: 1 });
    stage.text(p.text, { x: x0, y: s * 0.108, w: s - 2 * x0, h: s * 0.142, size: s * 0.125, font: 'hand', colour: 0xc22f1f, align: 'left', valign: 'middle', fit: true });

    // The middle is always accused, two or three others with it, never a whole neat row.
    const order = [0, 1, 2, 3, 5, 6, 7, 8].sort((l, r) => rnd.at(l) - rnd.at(r)), picked = [4, order[0], order[1]];
    const last = order.find((c, i) => i > 1 && !picked.includes(8 - c));
    if (last !== undefined && rnd.at(50) < 0.6) picked.push(last);
    const part = a.w / 3;
    for (let c = 0; c < 9; c++) {
      const on = picked.includes(c), cx = c % 3, cy = (c - cx) / 3, inset = on ? n * 0.07 : 0;
      const x = x0 + cx * (n + gap) + inset, y = y0 + cy * (n + gap) + inset, w = n - 2 * inset;
      stage.rect(x, y, w, w, { fill: 0xbfe3f3 }).image(a, { x, y, w, h: w, crop: [cx * part, cy * part, part, part] });
    }
    for (const c of picked) {
      const cx = c % 3, cy = (c - cx) / 3, w = n * 1.12, x = x0 + cx * (n + gap) - n * 0.06, y = y0 + cy * (n + gap) - n * 0.06, t = n * 0.36;
      stage.art('captcha/ring', { x, y, w, rot: rnd.at(20 + c) * 6.28 });
      stage.art('captcha/tick', { x: x + w - t * 0.95, y: y - t * 0.02, w: t });
    }
  },
};
