const DOWN = 0.62; // share of the loop the hand spends pressing

// 0 at rest, 1 fully squashed, slightly below 0 while the head springs back.
const press = t => (t < DOWN
  ? Math.sin(Math.PI * t / DOWN) ** 1.35
  : -0.1 * Math.sin(Math.PI * (t - DOWN) / (1 - DOWN)));

export default {
  name: 'petpet', title: 'PetPet', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 0.6,
  params: [],
  art: ['petpet/hand'],
  draw({ stage, a, t }) {
    const s = stage.w, q = press(t);
    const w = s * (0.8 + 0.13 * q), h = s * (0.8 - 0.2 * q), top = s * 0.99 - h;
    stage.image(a, { x: (s - w) / 2, y: top, w, h, mask: 'circle' });
    const hand = s * 0.86;
    // A flat head has its eyes closer to the top, so the hand sinks in less than the head gives way.
    stage.art('petpet/hand', {
      x: s * 0.13, y: top - s * 0.582 - s * 0.05 * q, w: hand, h: hand,
      rot: 0.122 - 0.227 * q, cx: 0.75, cy: 0.363,
    });
  },
};
