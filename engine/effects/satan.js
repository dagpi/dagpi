const LINE = 14 / 512;

export default {
  name: 'satan', title: 'Satan', group: 'overlay',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 512, web: 512 },
  params: [],
  art: ['satan/horns', 'satan/tail', 'satan/flames'],
  draw({ stage, a }) {
    const s = stage.w, size = Math.round(s * 0.585), x = (s - size) / 2, y = s * 0.235, r = size / 2;
    // Firelight from below: the lower the pixel, the less green and blue is left.
    const face = stage.layer(size, size);
    face.clear(0xbfe3f3).image(a, { w: size, h: size });
    const d = face.d;
    for (let j = 0, i = 0; j < size; j++) {
      const v = j / size, k = 0.12 + 0.62 * v * v, warm = 26 + 60 * v;
      for (let c = 0; c < size; c++, i += 4) {
        const grey = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) * k;
        d[i] = d[i] * (1 - k) + grey + warm;
        d[i + 1] = d[i + 1] * (1 - k) + grey * 0.35;
        d[i + 2] = d[i + 2] * (1 - k) * 0.92 + grey * 0.2;
      }
    }
    stage.art('satan/tail').art('satan/horns');
    stage.image(face, { x, y, mask: 'circle' });
    stage.ellipse(x + r, y + r, r, r, { stroke: 0x1e2328, width: s * LINE });
    stage.art('satan/flames');
  },
};
