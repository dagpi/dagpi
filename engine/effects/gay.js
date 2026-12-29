import pride, { drawPride } from './pride.js';

export default { ...pride, name: 'gay', title: 'Gay', params: [], draw: ctx => drawPride(ctx, 'gay') };
