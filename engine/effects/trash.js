const LINE = 14 / 512;

export default {
  name: 'trash', title: 'Trash', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['trash/back', 'trash/front', 'trash/lid', 'trash/fly'],
  draw({ stage, a }) {
    const s = stage.w, r = s * 0.265, x = s / 2, y = s * 0.45;
    stage.art('trash/back');
    stage.ellipse(x, y, r - 1, r - 1, { fill: 0xbfe3f3 });
    stage.image(a, { x: x - r, y: y - r, w: 2 * r, h: 2 * r, mask: 'circle' });
    stage.ellipse(x, y, r, r, { stroke: 0x1e2328, width: s * LINE });
    stage.art('trash/front');
    // The lid rides on the head, pushed up on one side.
    stage.art('trash/lid', { x: -s * 0.03, y: s * 0.015, rot: -0.2, cx: 0.5, cy: 0.2, w: s, h: s });
    const fly = s * 0.13;
    stage.art('trash/fly', { x: s * 0.845, y: s * 0.12, w: fly, rot: 0.5 });
    stage.art('trash/fly', { x: s * 0.03, y: s * 0.44, w: fly * 0.85, rot: -0.6, flip: true });
    const dash = { stroke: 0x9aa5ad, width: s * 0.011 };
    stage.line([s * 0.93, s * 0.3, s * 0.945, s * 0.325], dash).line([s * 0.945, s * 0.36, s * 0.935, s * 0.385], dash).line([s * 0.91, s * 0.41, s * 0.885, s * 0.425], dash);
    stage.line([s * 0.07, s * 0.405, s * 0.075, s * 0.38], dash).line([s * 0.09, s * 0.35, s * 0.11, s * 0.33], dash);
  },
};
