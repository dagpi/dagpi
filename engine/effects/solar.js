export default {
  name: 'solar', title: 'Solarize', group: 'colour',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    // The curve of an over-exposed print: rises to full light at the turning point, then falls back.
    const curve = new Uint8Array(256), top = 138;
    for (let v = 0; v < 256; v++) {
      const t = v < top ? v / top : (255 - v) / (255 - top);
      curve[v] = 255 * (0.35 * t + 0.65 * t * t * (3 - 2 * t));
    }
    const src = a.d, out = stage.d;
    for (let i = 0; i < out.length; i += 4) {
      out[i] = curve[src[i]];
      out[i + 1] = curve[src[i + 1]];
      out[i + 2] = curve[src[i + 2]];
      out[i + 3] = src[i + 3];
    }
  },
};
