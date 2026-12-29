const GOLDEN = 2.39996; // consecutive frames land far apart and never line up

export default {
  name: 'shake', title: 'Shake', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 0.6,
  params: [{ name: 'amount', type: 'number', min: 1, max: 10, default: 4 }],
  draw({ stage, a, i, n, p, rnd }) {
    const s = stage.w, reach = 0.004 + 0.0095 * p.amount;
    // Fear comes in waves: two shudders per loop with a tense moment between them.
    const pose = k => {
      k = (k + n) % n;
      const wave = 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * 2 * (k + 0.5) / n)) ** 0.7;
      const angle = k * GOLDEN + rnd.at(k) * 0.9, far = reach * s * wave * (0.75 + 0.25 * rnd.at(k + 50));
      const size = s * (1 - reach * 1.7);
      return {
        x: (s - size) / 2 + Math.cos(angle) * far, y: (s - size) / 2 + Math.sin(angle) * far * 0.8,
        w: size, h: size, rot: (k % 2 ? 1 : -1) * reach * wave * 0.9,
      };
    };
    stage.image(a, pose(i));
    // The eye still sees where the head was a moment ago.
    stage.image(a, { ...pose(i - 1), alpha: 0.28 });
  },
};
