import { blur } from '../core/pixels.js';
import { scaleOf } from './shared/filter.js';

export default {
  name: 'blur', title: 'Blur', group: 'filter',
  people: 1, optional: 0,
  input: 'whole',
  size: { api: 512, web: 512 },
  params: [{ name: 'amount', type: 'number', min: 1, max: 20, default: 6 }],
  draw({ stage, a, p }) {
    stage.d.set(blur(a, p.amount * scaleOf(stage.w, stage.h)).d);
  },
};
