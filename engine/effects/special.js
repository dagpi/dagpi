// Single-person animations that look good on any picture and need no settings.
const POOL = ['petpet', 'bonk', 'spin', 'shake', 'bomb', 'burn', 'freeze', 'earth', 'ground', 'cube', 'dissolve', 'shatter', 'glitch', 'rain', 'sketch', 'floor'];

export default {
  name: 'special', title: 'Special', group: 'motion',
  people: 1, optional: 0,
  input: 'square',
  size: { api: 256, web: 256 }, frames: { api: 10, web: 16 }, seconds: 1.6,
  params: [],
  // Never draws anything itself: the picture's own digest names the effect that will.
  pick: ({ hash }) => POOL[hash % POOL.length],
};
