const LINE = 14 / 512;

export default {
  name: 'angel', title: 'Angel', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['angel/wing', 'angel/halo', 'angel/cloud'],
  draw({ stage, a }) {
    const s = stage.w, d = s * 0.58, x = (s - d) / 2, y = s * 0.225, r = d / 2;
    stage.art('angel/wing').art('angel/wing', { flip: true });
    // Logos with a clear background get a sky, otherwise the wings would show through them.
    stage.ellipse(x + r, y + r, r - 1, r - 1, { fill: 0xbfe3f3 });
    stage.image(a, { x, y, w: d, h: d, mask: 'circle' });
    stage.ellipse(x + r, y + r, r, r, { stroke: 0x1e2328, width: s * LINE });
    stage.art('angel/halo').art('angel/cloud');
  },
};
