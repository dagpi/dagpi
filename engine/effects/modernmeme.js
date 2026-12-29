import { stripDraw, stripShape } from './lib/strip.js';

export default {
  name: 'modernmeme', title: 'Modern Meme', group: 'text',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'text', type: 'text', max: 240, required: true }],
  fonts: ['sans'],
  // No alignment: the script decides, so Arabic and Hebrew start on the right.
  shape: stripShape(undefined),
  draw: stripDraw(undefined),
};
