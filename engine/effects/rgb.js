const NAMES = ['Red', 'Green', 'Blue'], INKS = [0xc22f1f, 0x2e8b57, 0x12608f], SOFT = [0xf0c5bf, 0xc3dfd0, 0xbcd6e6];
const STEPS = 64;

export default {
  name: 'rgb', title: 'RGB chart', group: 'colour',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  fonts: ['mono'],
  words: ['Red Green Blue 0123456789 avg'],
  shape: ({ size }) => ({ w: size * 1.8, h: size }),
  draw({ stage, a }) {
    const { w, h } = stage, d = a.d, count = new Float64Array(STEPS * 3), mean = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      n++;
      for (let c = 0; c < 3; c++) { count[c * STEPS + (d[i + c] >> 2)]++; mean[c] += d[i + c]; }
    }
    stage.clear(0xffffff).rect(0, 0, h, h, { fill: 0xe8eef1 }).image(a, { x: 0, y: 0, w: h, h });
    const left = h + h * 0.06, right = w - h * 0.06, wide = right - left, line = Math.max(1, h / 256), small = h * 0.058;
    for (let c = 0; c < 3; c++) {
      const top = h * (0.02 + c * 0.323), foot = top + h * 0.25, high = h * 0.165;
      // Smoothed over neighbours; the square root keeps small groups visible next to a flat background.
      const v = [];
      let most = 0;
      for (let i = 0; i < STEPS; i++) {
        const at = k => count[c * STEPS + Math.max(0, Math.min(STEPS - 1, k))];
        v.push(Math.sqrt((at(i - 2) + at(i - 1) * 2 + at(i) * 3 + at(i + 1) * 2 + at(i + 2)) / 9));
        if (v[i] > most) most = v[i];
      }
      const curve = [];
      for (let i = 0; i < STEPS; i++) curve.push(left + wide * i / (STEPS - 1), foot - (most ? v[i] / most : 0) * high);
      stage.text(NAMES[c], { x: left, y: top, w: wide / 2, h: h * 0.075, font: 'mono', size: h * 0.066, align: 'left', valign: 'middle', colour: INKS[c] });
      stage.text(`avg ${n ? Math.round(mean[c] / n) : 0}`, { x: left + wide / 2, y: top, w: wide / 2, h: h * 0.075, font: 'mono', size: small, align: 'right', valign: 'middle', colour: 0x55606a });
      stage.poly([left, foot, ...curve, right, foot], { fill: SOFT[c] });
      stage.line(curve, { stroke: INKS[c], width: line * 1.8 });
      stage.line([left, foot, right, foot], { stroke: 0x1e2328, width: line });
      for (let k = 0; k <= 2; k++) {
        const x = left + wide * k / 2, box = wide / 3, x0 = k === 0 ? left : k === 1 ? x - box / 2 : right - box;
        stage.line([x, foot, x, foot + h * 0.013], { stroke: 0x1e2328, width: line });
        stage.text(['0', '128', '255'][k], { x: x0, y: foot + h * 0.013, w: box, h: small, font: 'mono', size: small * 0.9, align: ['left', 'center', 'right'][k], valign: 'middle', colour: 0x55606a });
      }
    }
  },
};
