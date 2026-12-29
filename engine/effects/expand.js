const SMALL = 0.26;

// Share of the frame's width over the loop: crouch, shoot past the edge, settle, sink back.
function reach(t) {
  if (t < 0.14) return SMALL - 0.07 * Math.sin(Math.PI * t / 0.14);
  if (t < 0.44) {
    const u = (t - 0.14) / 0.3;
    return SMALL + (1.13 - SMALL) * u ** 1.5 * (1.6 - 0.6 * u);
  }
  if (t < 0.74) {
    const u = (t - 0.44) / 0.3;
    return 1 + 0.13 * Math.cos(Math.PI * 3 * u) * (1 - u) ** 1.6;
  }
  const u = (t - 0.74) / 0.26;
  return 1 - (1 - SMALL) * u * u * (3 - 2 * u);
}

export default {
  name: 'expand', title: 'Expand', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 14, web: 28 }, seconds: 1.4,
  params: [],
  draw({ stage, a, t }) {
    const s = stage.w, now = reach(t), speed = reach((t + 0.02) % 1) - now;
    // Stretches a little while it moves fast, so the spring can be felt.
    const lean = Math.max(-0.09, Math.min(0.11, speed * 1.3)), w = s * now * (1 - lean), h = s * now * (1 + lean);
    stage.image(a, { x: (s - w) / 2, y: (s - h) / 2, w, h });
  },
};
