export default {
  name: 'tv', title: 'TV', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['tv/set', 'tv/glare'],
  draw({ stage, a }) {
    const s = stage.w, x = Math.round(s * 0.095), y = Math.round(s * 0.285), w = Math.round(s * 0.63), h = Math.round(s * 0.57);
    const screen = stage.layer(w, h);
    screen.clear(0x8ccbea).image(a, { x: 0, y: (h - w) * 0.42, w, h: w });
    // Lines a hundredth of the picture apart, and a tube that is darker towards its corners.
    const d = screen.d, step = Math.max(3, Math.round(s / 85));
    for (let j = 0, i = 0; j < h; j++) {
      const row = j % step === 0 ? 0.66 : 1.06, v = j / h * 2 - 1;
      for (let c = 0; c < w; c++, i += 4) {
        const u = c / w * 2 - 1, k = row * (1.06 - 0.34 * u * u * v * v - 0.1 * (u * u + v * v));
        d[i] = d[i] * k + 5; d[i + 1] = d[i + 1] * k + 8; d[i + 2] = d[i + 2] * k + 12;
      }
    }
    // A set with rounded corners is drawn over it; this keeps the square ones inside the case.
    stage.image(screen, { x, y });
    stage.art('tv/glare').art('tv/set');
  },
};
