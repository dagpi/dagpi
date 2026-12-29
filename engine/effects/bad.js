const PRINT = [-1, 0, 1, 0, 0, -1, 0, 1, -0.7, -0.7, 0.7, -0.7, -0.7, 0.7, 0.7, 0.7];

export default {
  name: 'bad', title: 'Bad', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['words/bad', 'shared/thumb-down'],
  draw({ stage, a, memo }) {
    const s = stage.w;
    stage.image(a);
    const stamp = memo('stamp', () => {
      const w = Math.round(s * 0.54), layer = stage.layer(w, w), edge = s * 0.012;
      // A thin pale rim keeps the red readable on red and on dark pictures.
      for (let k = 0; k < PRINT.length; k += 2) layer.art('words/bad', { x: PRINT[k] * edge, y: PRINT[k + 1] * edge, w, h: w, tint: 0xffffff });
      return layer.art('words/bad');
    });
    stage.image(stamp, { x: -s * 0.015, y: s * 0.565 });
    const w = s * 0.54;
    stage.art('shared/thumb-down', { x: s - w, y: -s * 0.1, w });
  },
};
