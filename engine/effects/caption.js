import { stripDraw, stripShape } from './lib/strip.js';

export default {
  name: 'caption', title: 'Caption', group: 'text',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [
    { name: 'text', type: 'text', max: 240, required: true },
    { name: 'format', type: 'choice', choices: ['gif', 'png', 'apng'], default: 'gif' },
  ],
  fonts: ['sans'],
  shape: stripShape('center'),
  draw: stripDraw('center'),
};
