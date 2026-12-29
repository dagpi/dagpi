const TAU = Math.PI * 2;

// Never stops, but runs four times faster in the middle than at the ends of the loop.
const turn = t => t - 0.6 * Math.sin(TAU * t) / TAU;

export default {
  name: 'spin', title: 'Spin', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 1.1,
  params: [{ name: 'direction', type: 'choice', choices: ['right', 'left'], default: 'right' }],
  draw({ stage, a, t, n, p, web }) {
    const s = stage.w, way = p.direction === 'left' ? -TAU : TAU;
    // An open shutter: the fast part smears, the slow part stays sharp.
    const open = (web ? 0.36 : 0.25) / n, spread = turn(t + open / 2) - turn(t - open / 2);
    const copies = Math.min(web ? 6 : 3, Math.max(1, Math.ceil(spread * (web ? 95 : 70))));
    for (let k = 0; k < copies; k++) {
      const at = copies > 1 ? t + open * (k / (copies - 1) - 0.5) : t;
      stage.image(a, { x: s * 0.01, y: s * 0.01, w: s * 0.98, h: s * 0.98, rot: way * turn(at), mask: 'circle', alpha: 1 / (k + 1) });
    }
  },
};
