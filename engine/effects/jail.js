const HAND = 0.7; // hands are kept small so they stay below the eyes
const BAR = 136 / 512; // the bar each hand holds, from its own side

export default {
  name: 'jail', title: 'Jail', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['jail/bars', 'shared/hand-grip-left', 'shared/hand-grip-right'],
  draw({ stage, a }) {
    stage.image(a);
    // A dim, slightly blue cell. Changing the colours keeps the picture's own transparency.
    const d = stage.d;
    for (let i = 0; i < d.length; i += 4) {
      const grey = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) * 0.16;
      d[i] = d[i] * 0.54 + grey;
      d[i + 1] = d[i + 1] * 0.57 + grey;
      d[i + 2] = d[i + 2] * 0.64 + grey;
    }
    stage.art('jail/bars');
    const s = stage.w, w = s * HAND, y = s - w;
    stage.art('shared/hand-grip-left', { x: BAR * (s - w), y, w });
    stage.art('shared/hand-grip-right', { x: (1 - BAR) * (s - w), y, w });
  },
};
