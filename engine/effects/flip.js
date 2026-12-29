export default {
  name: 'flip', title: 'Flip', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'axis', type: 'choice', choices: ['v', 'h'], default: 'v' }],
  draw({ stage, a, p }) {
    stage.image(a, { flip: p.axis });
  },
};
