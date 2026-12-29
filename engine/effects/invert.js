export default {
  name: 'invert', title: 'Invert', group: 'colour',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [],
  draw({ stage, a }) {
    const src = a.d, out = stage.d;
    for (let i = 0; i < out.length; i += 4) {
      out[i] = 255 - src[i];
      out[i + 1] = 255 - src[i + 1];
      out[i + 2] = 255 - src[i + 2];
      out[i + 3] = src[i + 3];
    }
  },
};
