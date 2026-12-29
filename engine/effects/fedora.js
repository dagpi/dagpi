const LINE = 14 / 512;

export default {
  name: 'fedora', title: 'Fedora', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['fedora/hat', 'shared/hand-hold'],
  draw({ stage, a }) {
    const s = stage.w, r = s * 0.33, x = s * 0.42, y = s * 0.64;
    stage.ellipse(x, y, r - 1, r - 1, { fill: 0xbfe3f3 });
    stage.image(a, { x: x - r, y: y - r, w: 2 * r, h: 2 * r, mask: 'circle' });
    stage.ellipse(x, y, r, r, { stroke: 0x1e2328, width: s * LINE });
    stage.art('fedora/hat', { x: x - s * 0.47, y: s * 0.045, w: s * 0.94, h: s * 0.94, rot: -0.13, cx: 0.5, cy: 0.35 });
    // The fingers close around the brim, the arm runs out of the lower right corner.
    const w = s * 0.52;
    stage.art('shared/hand-hold', { x: s * 0.79 - 0.42 * w, y: s * 0.345 - 0.36 * w, w });
  },
};
